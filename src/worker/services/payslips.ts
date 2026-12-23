import type {
  DepositCandidate,
  PayrollCode,
  Payslip,
  PayslipSave,
  payrollUpgradeSchema,
} from "@shared/schemas/payslip";
import { v7 } from "uuid";
import type { z } from "zod";
import { sha256Hex } from "../lib/crypto";
import { HttpError, invalid } from "../lib/errors";
import { preparePayslipIncome } from "./entries";
import { postingConflict, postingLocked, preparePayrollPosting } from "./payroll-posting";

const eligible = `e.kind = 'income' AND a.kind = 'bank' AND a.currency = 'DKK' AND a.archived_at IS NULL
  AND COALESCE(e.orig_currency, 'DKK') = 'DKK'
  AND COALESCE(e.orig_amount_minor, e.account_amount_minor) = e.account_amount_minor
  AND NOT EXISTS (SELECT 1 FROM payslips p WHERE p.entry_id = e.id)`;

const staleDeposit = () =>
  new HttpError(409, "deposit_changed", {
    message: "The deposit changed or was linked to another payslip. Refresh the matches and choose again.",
  });

export async function findDeposits(db: D1Database, user: string, payDate: string, net: number) {
  const { results } = await db
    .prepare(`SELECT e.id, e.version, e.date, a.name AS account, c.name AS category
    FROM entries e JOIN accounts a ON a.id = e.account_id JOIN categories c ON c.id = e.category_id
    WHERE e.user_id = ?1 AND e.account_amount_minor = ?2 AND ${eligible}
      AND e.date BETWEEN date(?3, '-7 days') AND date(?3, '+7 days')
    ORDER BY ABS(julianday(e.date) - julianday(?3)), e.id`)
    .bind(user, net, payDate)
    .all<DepositCandidate>();
  return results;
}

interface SlipRow {
  id: string;
  entry_id: string | null;
  posting_id: string | null;
  period_start: string;
  period_end: string;
  pay_date: string;
  net_minor: number;
  code: PayrollCode | null;
  amount_minor: number | null;
}

async function loadSlips(
  db: D1Database,
  user: string,
  filter: "p.id = ?2" | "p.pay_date BETWEEN ?2 AND ?3",
  ...args: string[]
) {
  const { results } = await db
    .prepare(`SELECT p.id, p.entry_id, p.period_start, p.period_end,
      p.pay_date, p.net_minor, l.code, l.amount_minor, g.id AS posting_id
    FROM payslips p LEFT JOIN payslip_lines l ON l.payslip_id = p.id
    LEFT JOIN payroll_postings g ON g.payslip_id = p.id
    WHERE p.user_id = ?1 AND ${filter}
    ORDER BY p.pay_date DESC, p.id, l.position`)
    .bind(user, ...args)
    .all<SlipRow>();
  const slips = new Map<string, Payslip>();
  for (const row of results) {
    let slip = slips.get(row.id);
    if (!slip) {
      slip = {
        id: row.id,
        entryId: row.entry_id,
        ...(row.posting_id ? { postingId: row.posting_id } : {}),
        periodStart: row.period_start,
        periodEnd: row.period_end,
        payDate: row.pay_date,
        netMinor: row.net_minor,
        lines: [],
      };
      slips.set(row.id, slip);
    }
    if (row.code !== null && row.amount_minor !== null)
      slip.lines.push({ code: row.code, amountMinor: row.amount_minor });
  }
  return [...slips.values()];
}

export const listPayslips = (db: D1Database, user: string, year: string) =>
  loadSlips(db, user, "p.pay_date BETWEEN ?2 AND ?3", `${year}-01-01`, `${year}-12-31`);

export async function getPayslip(db: D1Database, user: string, id: string) {
  const [slip] = await loadSlips(db, user, "p.id = ?2", id);
  if (!slip) throw new HttpError(404, "not_found");
  return slip;
}

async function sameFile(db: D1Database, user: string, fingerprint: string) {
  return db
    .prepare("SELECT id FROM payslips WHERE user_id = ? AND fingerprint = ?")
    .bind(user, fingerprint)
    .first<{ id: string }>();
}

const unreviewed = `SELECT id, pay_date, net_minor, identity FROM payslips
  WHERE user_id = ?1 AND period_start = ?2 AND period_end = ?3
  AND (identity = ?4 OR id NOT IN (SELECT value FROM json_each(?5)))`;

async function checkPeriod(db: D1Database, args: [string, string, string, string, string], identity: string) {
  const { results } = await db
    .prepare(unreviewed)
    .bind(...args)
    .all<{
      id: string;
      pay_date: string;
      net_minor: number;
      identity: string;
    }>();
  if (results.length) {
    throw new HttpError(409, "possible_duplicate", {
      matches: results.map(({ id, pay_date, net_minor }) => ({ id, payDate: pay_date, netMinor: net_minor })),
      samePayroll: results.some((row) => row.identity === identity),
    });
  }
}

export async function savePayslip(db: D1Database, user: string, input: PayslipSave) {
  if (input.ownerId !== user)
    throw new HttpError(409, "session_changed", {
      message: "The signed-in user changed. Reopen the importer.",
    });
  const replay = await sameFile(db, user, input.fingerprint);
  if (replay) return { slip: await getPayslip(db, user, replay.id), replay: true };

  const byCode = new Map<PayrollCode, number>();
  for (const line of input.lines) byCode.set(line.code, (byCode.get(line.code) ?? 0) + line.amountMinor);
  const identity = await sha256Hex(
    JSON.stringify([input.payDate, input.netMinor, Array.from(byCode).sort()]),
  );
  const periodArgs: [string, string, string, string, string] = [
    user,
    input.periodStart,
    input.periodEnd,
    identity,
    JSON.stringify(input.reviewedIds),
  ];
  const id = v7();
  const { deposit } = input;
  const statements: D1PreparedStatement[] = [];
  const entryId = "entryId" in deposit ? deposit.entryId : v7();
  const version = "entryId" in deposit ? deposit.version : 1;
  try {
    const posting =
      input.posting &&
      (await preparePayrollPosting(db, {
        userId: user,
        slipId: id,
        date: input.payDate,
        net: input.netMinor,
        lines: input.lines,
        accounts: input.posting,
        bankEntryId: entryId,
        bankVersion: version,
        newBankAccountId: "accountId" in deposit ? deposit.accountId : undefined,
      }));
    if (posting) statements.push(...posting.beforeSlip);
    else if ("accountId" in deposit) {
      if (!deposit.categoryId) throw invalid("categoryId", "Choose an income category.");
      statements.push(
        await preparePayslipIncome(db, user, {
          id: entryId,
          kind: "income",
          date: input.payDate,
          accountId: deposit.accountId,
          categoryId: deposit.categoryId,
          amountMinor: input.netMinor,
          currency: "DKK",
        }),
      );
    }
    // If the match disappeared, its version changed, or another slip won the race, the dependent
    // line insert fails its foreign key check. D1 rolls back the entire batch, including any deposit.
    statements.push(
      db
        .prepare(`INSERT INTO payslips (id, user_id, entry_id, fingerprint, identity, period_start, period_end, pay_date, net_minor)
    SELECT ?6, ?1, e.id, ?7, ?4, ?2, ?3, ?8, ?9 FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.id = ?10 AND e.version = ?11 AND e.user_id = ?1 AND e.account_amount_minor = ?9 AND ${eligible}
      AND NOT EXISTS (${unreviewed})`)
        .bind(...periodArgs, id, input.fingerprint, input.payDate, input.netMinor, entryId, version),
    );
    statements.push(
      db
        .prepare(`INSERT INTO payslip_lines (payslip_id, position, code, amount_minor)
    SELECT ?1, CAST(key AS INTEGER), json_extract(value, '$.code'), json_extract(value, '$.amountMinor')
    FROM json_each(?2)`)
        .bind(id, JSON.stringify(input.lines)),
    );
    if (posting) statements.push(...posting.afterSlip);
    await db.batch(statements);
  } catch (error) {
    const saved = await sameFile(db, user, input.fingerprint);
    if (saved) return { slip: await getPayslip(db, user, saved.id), replay: true };
    await checkPeriod(db, periodArgs, identity);
    if (error instanceof Error && error.message.includes("FOREIGN KEY constraint failed"))
      throw input.posting ? postingConflict() : staleDeposit();
    throw error;
  }
  return { slip: await getPayslip(db, user, id), replay: false };
}

export async function postSavedPayslip(
  db: D1Database,
  user: string,
  id: string,
  input: z.infer<typeof payrollUpgradeSchema>,
) {
  const slip = await getPayslip(db, user, id);
  if (slip.postingId) return slip;
  const { entryId, version, accountId } = await upgradeDeposit(db, slip, input.deposit);
  try {
    const posting = await preparePayrollPosting(db, {
      userId: user,
      slipId: id,
      date: slip.payDate,
      net: slip.netMinor,
      lines: slip.lines,
      accounts: input.posting,
      bankEntryId: entryId,
      bankVersion: version,
      newBankAccountId: accountId,
    });
    const attach = db
      .prepare(`UPDATE payslips SET entry_id = ?1 WHERE id = ?2 AND user_id = ?3 AND entry_id IS NULL
      AND EXISTS (SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.id = ?1
        AND e.version = ?4 AND e.user_id = ?3 AND e.account_amount_minor = payslips.net_minor AND ${eligible})`)
      .bind(entryId, id, user, version);
    await db.batch([...posting.beforeSlip, ...(slip.entryId ? [] : [attach]), ...posting.afterSlip]);
  } catch (error) {
    const updated = await getPayslip(db, user, id);
    if (updated.postingId) return updated;
    if (error instanceof Error && /FOREIGN KEY constraint failed/.test(error.message))
      throw postingConflict();
    throw error;
  }
  return getPayslip(db, user, id);
}

async function upgradeDeposit(
  db: D1Database,
  slip: Payslip,
  deposit: z.infer<typeof payrollUpgradeSchema>["deposit"],
): Promise<{ entryId: string; version: number; accountId?: string }> {
  if (slip.entryId) {
    if (deposit) {
      if (!("entryId" in deposit) || deposit.entryId !== slip.entryId) throw postingConflict();
      return deposit;
    }
    const entry = await db
      .prepare("SELECT version FROM entries WHERE id = ?")
      .bind(slip.entryId)
      .first<{ version: number }>();
    if (!entry) throw postingConflict();
    return { entryId: slip.entryId, version: entry.version };
  }
  if (!deposit) throw invalid("deposit", "Choose a bank deposit before posting payroll.");
  return "entryId" in deposit ? deposit : { entryId: v7(), version: 1, accountId: deposit.accountId };
}

export async function changeDeposit(
  db: D1Database,
  user: string,
  id: string,
  link: { entryId: string; version: number } | null,
) {
  if ((await getPayslip(db, user, id)).postingId) throw postingLocked();
  if (!link) {
    await db
      .prepare(`UPDATE payslips SET entry_id = NULL WHERE id = ? AND user_id = ?
      AND NOT EXISTS (SELECT 1 FROM payroll_postings WHERE payslip_id = payslips.id)`)
      .bind(id, user)
      .run();
    const slip = await getPayslip(db, user, id);
    if (slip.postingId) throw postingLocked();
    return slip;
  }
  const { meta } = await db
    .prepare(`UPDATE payslips SET entry_id = ?3
    WHERE id = ?1 AND user_id = ?2 AND entry_id IS NULL AND EXISTS (
      SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.id = ?3 AND e.version = ?4
      AND e.user_id = ?2 AND e.account_amount_minor = payslips.net_minor AND ${eligible})`)
    .bind(id, user, link.entryId, link.version)
    .run();
  const slip = await getPayslip(db, user, id);
  if (!meta.changes && slip.entryId !== link.entryId) throw staleDeposit();
  return slip;
}
