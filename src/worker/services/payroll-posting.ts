import type { CurrencyCode } from "@shared/money";
import { type PayrollCategory, payrollCategories, payrollPostingLines } from "@shared/payroll-posting";
import { type PayrollAccounts, type PayrollLine, payrollLabels, payrollNet } from "@shared/schemas/payslip";
import { v5, v7 } from "uuid";
import { baseValueFromSnapshot, loadBaseValueSnapshot } from "../fx/base-value";
import { safeToday } from "../fx/today";
import { HttpError, invalid } from "../lib/errors";
import { nowIso } from "../lib/time";

export const postingLocked = () =>
  new HttpError(409, "payroll_posted", {
    message: "Undo the payroll posting from the saved payslip before changing these entries.",
  });

export const postingConflict = () =>
  new HttpError(409, "payroll_changed", {
    message: "The deposit or a posting account changed. Refresh the payslip and try again.",
  });

const categoryLookup = `(SELECT c.id FROM categories c WHERE c.name = ?1 COLLATE NOCASE
  AND c.type = ?2 AND c.archived_at IS NULL AND c.parent_id IS ?3 ORDER BY c.id LIMIT 1)`;
const taxesLookup = `(SELECT id FROM categories WHERE name = 'Taxes' COLLATE NOCASE AND type = 'expense'
  AND parent_id IS NULL AND archived_at IS NULL ORDER BY id LIMIT 1)`;

function categoryInsert(db: D1Database, key: PayrollCategory, now: string) {
  const category = payrollCategories[key];
  const child = "child" in category;
  return db
    .prepare(`INSERT INTO categories (id, name, type, parent_id, icon, colour, created_at, updated_at)
    SELECT ?4, ?1, ?2, ${child ? taxesLookup : "?3"}, 'IconReceipt2', ?5, ?6, ?6
    WHERE ${categoryLookup.replace("?3", child ? taxesLookup : "?3")} IS NULL`)
    .bind(category.name, category.type, null, v7(), child ? null : "#5f3dc4", now);
}

function accountInsert(db: D1Database, id: string, name: string, kind: "clearing" | "pension", now: string) {
  return db
    .prepare(`INSERT INTO accounts (id, name, currency, kind, opening_minor, created_at, updated_at)
    VALUES (?1, ?2, 'DKK', ?3, 0, ?4, ?4) ON CONFLICT(id) DO NOTHING`)
    .bind(id, name, kind, now);
}

interface PostingInput {
  userId: string;
  slipId: string;
  date: string;
  net: number;
  lines: PayrollLine[];
  accounts: PayrollAccounts;
  bankEntryId: string;
  bankVersion: number;
  newBankAccountId?: string;
}

export async function preparePayrollPosting(db: D1Database, input: PostingInput) {
  if (payrollNet(input.lines) !== input.net)
    throw invalid("lines", "Payroll lines must balance to the bank deposit.");
  const planned = payrollPostingLines(input.lines);
  const household = await db
    .prepare("SELECT base_currency, timezone FROM household WHERE id = 1")
    .first<{ base_currency: CurrencyCode; timezone: string }>();
  if (!household) throw new HttpError(409, "setup_required");
  const valuation = {
    accountCurrency: "DKK" as const,
    baseCurrency: household.base_currency,
    entryDate: input.date,
    today: safeToday(household.timezone),
  };
  const rates = await loadBaseValueSnapshot(db, valuation);
  const value = (accountAmountMinor: number) =>
    baseValueFromSnapshot({ ...valuation, accountAmountMinor }, rates);
  const now = nowIso();
  const clearingId = `payroll-clearing-${input.userId}`;
  const beforeSlip = [accountInsert(db, clearingId, "Payroll clearing", "clearing", now)];
  const destinations = new Map<string, string>();
  for (const key of ["pension", "atp"] as const) {
    if (!planned.some((line) => line.destination === key)) continue;
    const choice = input.accounts[key];
    if (!choice) throw invalid(key, `Choose a ${key === "atp" ? "DKK ATP" : "DKK pension"} account.`);
    if ("accountId" in choice) {
      const active = await db
        .prepare(
          "SELECT id FROM accounts WHERE id = ? AND currency = 'DKK' AND kind = 'pension' AND archived_at IS NULL",
        )
        .bind(choice.accountId)
        .first();
      if (!active) throw invalid(key, "Choose an active DKK pension account.");
      destinations.set(key, choice.accountId);
    } else {
      // Separate imports that confirm the same new pension account share one destination.
      const id = v5(`brutal-budget/payroll/${input.userId}/${choice.name.toLowerCase()}`, v5.URL);
      destinations.set(key, id);
      beforeSlip.push(accountInsert(db, id, choice.name, "pension", now));
    }
  }
  const keys = new Set<PayrollCategory>(["salary"]);
  for (const line of planned) if (line.kind !== "transfer") keys.add(line.category);
  if (keys.has("a_skat") || keys.has("am_bidrag")) beforeSlip.push(categoryInsert(db, "taxes", now));
  for (const key of keys) beforeSlip.push(categoryInsert(db, key, now));

  // Create the same net-income row used for legacy imports, then convert it with the other posting rows.
  if (input.newBankAccountId) {
    const netValue = value(input.net);
    beforeSlip.push(
      db
        .prepare(`INSERT INTO entries (id, kind, date, user_id, account_id, account_amount_minor,
      base_amount_minor, fx_state, rate_scaled, rate_date, category_id, created_at, updated_at)
      SELECT ?1, 'income', ?2, ?3, a.id, ?4, ?5, ?6, ?7, ?8,
        (SELECT id FROM categories WHERE type = 'income' AND name = 'Salary' COLLATE NOCASE
          AND archived_at IS NULL AND parent_id IS NULL ORDER BY id LIMIT 1), ?9, ?9
      FROM accounts a WHERE a.id = ?10 AND a.kind = 'bank' AND a.currency = 'DKK' AND a.archived_at IS NULL`)
        .bind(
          input.bankEntryId,
          input.date,
          input.userId,
          input.net,
          netValue.baseAmountMinor,
          netValue.fxState,
          netValue.rateScaled,
          netValue.rateDate,
          now,
          input.newBankAccountId,
        ),
    );
  }

  const id = v7();
  const afterSlip = [
    db
      .prepare(`INSERT INTO payroll_postings (id, payslip_id, bank_entry_id, bank_account_id,
    original_category_id, original_currency, original_minor)
    SELECT ?1, p.id, e.id, e.account_id, e.category_id, e.orig_currency, e.orig_amount_minor
    FROM payslips p JOIN entries e ON e.id = p.entry_id JOIN accounts a ON a.id = e.account_id
    WHERE p.id = ?2 AND p.user_id = ?3 AND e.id = ?4 AND e.version = ?5 AND e.kind = 'income'
      AND e.user_id = p.user_id AND e.account_amount_minor = p.net_minor AND a.kind = 'bank'
      AND a.currency = 'DKK' AND a.archived_at IS NULL AND COALESCE(e.orig_currency, 'DKK') = 'DKK'
      AND COALESCE(e.orig_amount_minor, e.account_amount_minor) = e.account_amount_minor`)
      .bind(id, input.slipId, input.userId, input.bankEntryId, input.bankVersion),
    // This FK check aborts the whole batch when the guarded insert above matched no rows.
    db
      .prepare("INSERT INTO payroll_posting_entries (entry_id, posting_id, role) VALUES (?1, ?2, 'bank')")
      .bind(input.bankEntryId, id),
    db
      .prepare(`UPDATE entries SET kind = 'transfer', to_account_id = account_id, to_amount_minor = account_amount_minor,
      account_id = ?1, category_id = NULL, orig_currency = NULL, orig_amount_minor = NULL,
      version = version + 1, updated_at = ?2 WHERE id = ?3`)
      .bind(clearingId, now, input.bankEntryId),
  ];

  for (const line of planned) {
    const entryId = v7();
    const destination = line.destination ? (destinations.get(line.destination) ?? null) : null;
    const valued = value(line.amountMinor);
    const category = line.kind === "transfer" ? null : payrollCategories[line.category];
    const child = category && "child" in category;
    const pension = `(SELECT id FROM accounts WHERE id = ?14 AND currency = 'DKK' AND kind = 'pension' AND archived_at IS NULL)`;
    const from = line.kind === "transfer" ? (line.reverse ? pension : "?13") : destination ? pension : "?13";
    const to = line.kind === "transfer" ? (line.reverse ? "?13" : pension) : "NULL";
    afterSlip.push(
      db
        .prepare(`INSERT INTO entries (id, kind, date, user_id, account_id, account_amount_minor,
      to_account_id, to_amount_minor, base_amount_minor, fx_state, rate_scaled, rate_date, category_id,
      notes, created_at, updated_at)
      SELECT ?1, ?2, ?3, ?4, ${from}, ?5, ${to}, CASE WHEN ?2 = 'transfer' THEN ?5 END,
        ?6, ?7, ?8, ?9, (SELECT c.id FROM categories c WHERE c.type = ?2 AND c.name = ?10 COLLATE NOCASE
          AND c.archived_at IS NULL AND c.parent_id IS ${child ? taxesLookup : "NULL"} ORDER BY c.id LIMIT 1), ?11, ?12, ?12
      WHERE ?13 IS NOT NULL AND (?14 IS NULL OR ${pension} IS NOT NULL)`)
        .bind(
          entryId,
          line.kind,
          input.date,
          input.userId,
          line.amountMinor,
          valued.baseAmountMinor,
          valued.fxState,
          valued.rateScaled,
          valued.rateDate,
          category?.name ?? null,
          payrollLabels[line.code],
          now,
          clearingId,
          destination,
        ),
    );
    afterSlip.push(
      db
        .prepare("INSERT INTO payroll_posting_entries (entry_id, posting_id, role) VALUES (?1, ?2, ?3)")
        .bind(entryId, id, line.code),
    );
  }
  return { beforeSlip, afterSlip };
}

export async function undoPayrollPosting(db: D1Database, user: string, payslipId: string, postingId: string) {
  const posting = await db
    .prepare(`SELECT g.id, g.bank_entry_id, g.bank_account_id, g.original_category_id,
      g.original_currency, g.original_minor
    FROM payroll_postings g JOIN payslips p ON p.id = g.payslip_id
    WHERE p.id = ?1 AND (p.user_id = ?2 OR p.imported_by = ?2) AND g.id = ?3`)
    .bind(payslipId, user, postingId)
    .first<{
      id: string;
      bank_entry_id: string;
      bank_account_id: string;
      original_category_id: string;
      original_currency: string | null;
      original_minor: number | null;
    }>();
  if (!posting) return;
  const generated = await db
    .prepare("SELECT entry_id FROM payroll_posting_entries WHERE posting_id = ? AND role <> 'bank'")
    .bind(posting.id)
    .all<{ entry_id: string }>();
  await db.batch([
    db
      .prepare(`UPDATE entries SET kind = 'income', account_id = ?1, category_id = ?2, orig_currency = ?3,
      orig_amount_minor = ?4, to_account_id = NULL, to_amount_minor = NULL, version = version + 1, updated_at = ?5
      WHERE id = ?6 AND EXISTS (SELECT 1 FROM payroll_postings WHERE id = ?7)`)
      .bind(
        posting.bank_account_id,
        posting.original_category_id,
        posting.original_currency,
        posting.original_minor,
        nowIso(),
        posting.bank_entry_id,
        posting.id,
      ),
    db.prepare("DELETE FROM payroll_postings WHERE id = ?").bind(posting.id),
    db
      .prepare("DELETE FROM entries WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(generated.results.map((row) => row.entry_id))),
  ]);
}
