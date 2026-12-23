import { env } from "cloudflare:workers";
import type { Payslip, PayslipSave } from "@shared/schemas/payslip";
import { v7 } from "uuid";
import { beforeEach, expect, it } from "vitest";
import { createApp } from "../../src/worker/app";
import { sha256Hex } from "../../src/worker/lib/crypto";

const app = createApp();
const origin = "https://app.test";
const input: PayslipSave = {
  ownerId: "alice",
  fingerprint: "a".repeat(64),
  periodStart: "2025-12-01",
  periodEnd: "2025-12-31",
  payDate: "2026-01-02",
  netMinor: 3_109_400,
  reviewedIds: [],
  lines: [
    { code: "gross", amountMinor: 5_000_000 },
    { code: "employee_pension", amountMinor: 500_000 },
    { code: "employee_atp", amountMinor: 9_900 },
    { code: "am_bidrag", amountMinor: 359_200 },
    { code: "a_skat", amountMinor: 986_500 },
    { code: "lunch", amountMinor: 35_000 },
    { code: "employer_pension", amountMinor: 200_000 },
  ],
  deposit: { accountId: "dkk", categoryId: "salary" },
};

const call = (method: string, path: string, body?: unknown, user = "alice") =>
  app.request(
    `${origin}/api${path}`,
    {
      method,
      headers: { origin, "content-type": "application/json", cookie: `__Host-bb_session=pay-${user}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );

beforeEach(async () => {
  const now = new Date().toISOString();
  await env.DB.batch([
    ...[
      "payroll_postings",
      "payslips",
      "entries",
      "import_batches",
      "sessions",
      "accounts",
      "categories WHERE parent_id IS NOT NULL",
      "categories",
      "users",
      "household",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    env.DB.prepare(
      "INSERT INTO household (id, base_currency, timezone, argon_params, created_at) VALUES (1, 'DKK', 'Europe/Copenhagen', '{}', ?)",
    ).bind(now),
    env.DB.prepare(`INSERT INTO users (id, email, name, salt, verifier, created_at, updated_at) VALUES
      ('alice', 'alice@test.example', 'Alice', 's', 'v', ?1, ?1), ('bob', 'bob@test.example', 'Bob', 's', 'v', ?1, ?1)`).bind(
      now,
    ),
    ...(await Promise.all(
      ["alice", "bob"].map(async (user) =>
        env.DB.prepare(`INSERT INTO sessions
      (token_hash, user_id, created_at, last_used_at, expires_at) VALUES (?1, ?2, ?3, ?3, ?4)`).bind(
          await sha256Hex(`pay-${user}`),
          user,
          now,
          new Date(Date.now() + 86_400_000).toISOString(),
        ),
      ),
    )),
    env.DB.prepare(`INSERT INTO accounts (id, name, currency, opening_minor, created_at, updated_at)
      VALUES ('dkk', 'DKK account', 'DKK', 0, ?1, ?1)`).bind(now),
    env.DB.prepare(`INSERT INTO categories (id, type, name, icon, colour, created_at, updated_at)
      VALUES ('salary', 'income', 'Salary', 'IconCash', '#2f9e44', ?1, ?1)`).bind(now),
  ]);
});

const posting = { pension: { name: "Pension" }, atp: { name: "ATP" } };

it("imports for a partner and credits their deposit, tax and pension entries", async () => {
  const entryId = v7();
  const deposit = {
    id: entryId,
    kind: "income",
    accountId: "dkk",
    categoryId: "salary",
    date: input.payDate,
    amountMinor: input.netMinor,
    currency: "DKK",
  };
  expect((await call("POST", "/entries", deposit, "bob")).status).toBe(201);
  expect((await call("POST", "/entries", { ...deposit, id: v7() })).status).toBe(201);
  const matches = await call("POST", "/payslips/deposits", {
    payDate: input.payDate,
    netMinor: input.netMinor,
    ownerId: "bob",
  });
  expect(await matches.json()).toMatchObject([{ id: entryId }]);
  const request = {
    ...input,
    ownerId: "bob",
    importerId: "alice",
    posting,
    deposit: { entryId, version: 1 },
  };
  expect((await call("POST", "/payslips", { ...request, ownerId: "elsewhere" })).status).toBe(422);
  expect((await call("POST", "/payslips", { ...request, importerId: "bob" })).status).toBe(409);
  const saved = await call("POST", "/payslips", request);
  const slip = await saved.json<Payslip>();
  expect(saved.status, JSON.stringify(slip)).toBe(201);
  expect(slip).toMatchObject({ ownerId: "bob", ownerName: "Bob", entryId });
  expect(await (await call("GET", "/payslips?year=2026", undefined, "bob")).json()).toEqual([slip]);
  expect(await (await call("GET", `/payslips/${slip.id}`)).json()).toEqual(slip);
  expect(
    await env.DB.prepare(`SELECT DISTINCT e.user_id FROM entries e JOIN payroll_posting_entries p ON p.entry_id = e.id
    WHERE p.posting_id = ?`)
      .bind(slip.postingId)
      .all(),
  ).toMatchObject({ results: [{ user_id: "bob" }] });
  expect((await call("POST", "/payslips", { ...request, ownerId: "alice" })).status).toBe(409);
  expect((await call("DELETE", `/payslips/${slip.id}/posting/${slip.postingId}`)).status).toBe(200);
  expect(await (await call("GET", `/entries/${entryId}`)).json()).toMatchObject({
    kind: "income",
    userId: "bob",
  });
});

it("asks for confirmation without exposing a partner's private payslip details", async () => {
  const first = await call("POST", "/payslips", { ...input, ownerId: "bob" }, "bob");
  expect(first.status).toBe(201);
  const request = { ...input, ownerId: "bob", payDate: "2026-01-03", fingerprint: "b".repeat(64) };
  const warning = await call("POST", "/payslips", request);
  expect(warning.status).toBe(409);
  expect(await warning.json()).toMatchObject({ matches: [], partnerMatches: true, samePayroll: false });
  expect((await call("POST", "/payslips", { ...request, reviewedPartnerMatches: true })).status).toBe(201);
});

it("posts gross pay, taxes and pension atomically, and retries return the same posting", async () => {
  const request = { ...input, posting, deposit: { accountId: "dkk" } };
  const replies = await Promise.all([call("POST", "/payslips", request), call("POST", "/payslips", request)]);
  const bodies = await Promise.all(replies.map((reply) => reply.json<Payslip>()));
  expect(replies.map((reply) => reply.status).sort(), JSON.stringify(bodies)).toEqual([200, 201]);
  const slip = bodies[0]!;
  expect(slip.postingId).toBeTruthy();
  expect(bodies[1]).toEqual(slip);
  const accounts = await (await call("GET", "/accounts")).json();
  expect(accounts).toHaveLength(3);
  expect(accounts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "dkk", balanceMinor: 3_109_400 }),
      expect.objectContaining({ name: "Pension", kind: "pension", balanceMinor: 700_000 }),
      expect.objectContaining({ name: "ATP", kind: "pension", balanceMinor: 9_900 }),
    ]),
  );
  const month = await (await call("GET", "/month/2026-01")).json();
  expect(month).toMatchObject({ totals: { incomeMinor: 5_200_000, expenseMinor: 1_380_700 } });
  expect(await (await call("GET", "/stats/2026")).json()).toMatchObject({
    byCategory: expect.arrayContaining([
      expect.objectContaining({ name: "Taxes", type: "expense", totalMinor: 1_345_700 }),
    ]),
  });
  const taxes = await env.DB.prepare(`SELECT c.name, e.account_amount_minor AS amount FROM entries e
    JOIN categories c ON c.id = e.category_id JOIN categories p ON p.id = c.parent_id WHERE p.name = 'Taxes'
    ORDER BY c.name`).all();
  expect(taxes.results).toEqual([
    { name: "A-skat", amount: 986_500 },
    { name: "AM-bidrag", amount: 359_200 },
  ]);
  expect(
    await env.DB.prepare(`SELECT SUM(CASE WHEN e.to_account_id = a.id THEN e.to_amount_minor
    WHEN e.kind = 'income' THEN e.account_amount_minor ELSE -e.account_amount_minor END) AS balance
    FROM accounts a JOIN entries e ON e.account_id = a.id OR e.to_account_id = a.id WHERE a.kind = 'clearing'`).first(),
  ).toEqual({ balance: 0 });
  expect((await call("DELETE", `/entries/${slip.entryId}?version=2`)).status).toBe(409);
  expect((await call("DELETE", `/payslips/${slip.id}`)).status).toBe(409);
  expect((await call("DELETE", `/payslips/${slip.id}/posting/${slip.postingId}`)).status).toBe(200);
  expect(await (await call("GET", `/entries/${slip.entryId}`)).json()).toMatchObject({
    kind: "income",
    accountId: "dkk",
    amountMinor: input.netMinor,
    version: 3,
  });
  expect(await env.DB.prepare("SELECT count(*) AS count FROM entries").first()).toEqual({ count: 1 });
});

it("upgrades a saved slip linked to a CSV deposit without changing its bank movement or provenance", async () => {
  const id = v7();
  const batch = await (
    await call("POST", "/import/batches", { fileName: "bank.csv", fileSha256: "b".repeat(64), rowCount: 1 })
  ).json<{ id: string }>();
  const bankDate = "2025-12-31";
  await env.DB.prepare(`INSERT INTO entries (id,kind,date,user_id,account_id,account_amount_minor,base_amount_minor,fx_state,
      category_id,notes,fingerprint,import_batch_id,created_at,updated_at)
    VALUES (?1,'income',?2,'alice','dkk',?3,?3,'fixed','salary','CSV import','test-csv-fingerprint',?4,?2,?2)`)
    .bind(id, bankDate, input.netMinor, batch.id)
    .run();
  const legacy = await call("POST", "/payslips", { ...input, deposit: { entryId: id, version: 1 } });
  const slip = await legacy.json<Payslip>();
  expect(legacy.status).toBe(201);
  const upgraded = await call("POST", `/payslips/${slip.id}/posting`, { posting });
  const posted = await upgraded.json<Payslip>();
  expect(upgraded.status, JSON.stringify(posted)).toBe(200);
  expect(posted.entryId).toBe(id);
  const bank = await (await call("GET", `/entries/${id}`)).json();
  expect(bank).toMatchObject({
    kind: "transfer",
    toAccountId: "dkk",
    toAmountMinor: input.netMinor,
    date: bankDate,
    fingerprint: "test-csv-fingerprint",
    importBatchId: batch.id,
    notes: "CSV import",
  });
  expect(await (await call("GET", `/import/batches/${batch.id}/undo-preview`)).json()).toMatchObject({
    payrollCount: 1,
  });
  expect((await call("DELETE", `/import/batches/${batch.id}?confirm=1`)).status).toBe(409);
  const csvRow = {
    rowNumber: 1,
    occurrence: 1,
    date: bankDate,
    type: "income",
    amountMinor: input.netMinor,
    currency: "DKK",
    accountId: "dkk",
    categoryPath: { parent: "Salary" },
    userId: "alice",
  };
  expect(await (await call("POST", "/import/check", { rows: [csvRow] })).json()).toMatchObject({
    results: [{ exists: false, possiblePayrollMatch: true }],
  });
  expect(
    await (await call("POST", `/import/batches/${batch.id}/rows`, { rows: [csvRow] })).json(),
  ).toMatchObject({ inserted: 0, failed: [{ rowNumber: 1 }] });
  expect((await call("DELETE", `/payslips/${slip.id}/posting/${posted.postingId}`)).status).toBe(200);
  expect((await call("DELETE", `/import/batches/${batch.id}?confirm=1`)).status).toBe(204);
  expect(await (await call("GET", `/payslips/${slip.id}`)).json()).toMatchObject({ entryId: null });
});

it("rolls back generated accounts, categories and entries when the bank account is ineligible", async () => {
  expect(
    (await call("POST", "/payslips", { ...input, posting, deposit: { accountId: "missing" } })).status,
  ).toBe(409);
  expect(await env.DB.prepare("SELECT count(*) AS count FROM accounts").first()).toEqual({ count: 1 });
  expect(await env.DB.prepare("SELECT count(*) AS count FROM categories").first()).toEqual({ count: 1 });
  expect(await env.DB.prepare("SELECT count(*) AS count FROM entries").first()).toEqual({ count: 0 });
});

it("books one net deposit on concurrent retries and reports only to the owner in the payment year", async () => {
  const results = await Promise.all([call("POST", "/payslips", input), call("POST", "/payslips", input)]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
  const slip = await results[0]!.json<Payslip>();
  expect(await results[1]!.json<Payslip>()).toEqual(slip);
  expect(
    await env.DB.prepare("SELECT count(*) AS count, sum(account_amount_minor) AS total FROM entries").first(),
  ).toEqual({ count: 1, total: input.netMinor });
  expect(await (await call("GET", "/payslips?year=2025")).json()).toEqual([]);
  expect(await (await call("GET", "/payslips?year=2026")).json()).toEqual([slip]);
  expect(await (await call("GET", "/payslips?year=2026", undefined, "bob")).json()).toEqual([]);
  expect((await call("GET", `/payslips/${slip.id}`, undefined, "bob")).status).toBe(404);
  expect((await call("GET", "/payslips?year=2026", undefined, "anonymous")).status).toBe(401);
  const duplicate = await call("POST", "/payslips", { ...input, fingerprint: "b".repeat(64) });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ error: "possible_duplicate", samePayroll: true });
});

it("rolls back stale link attempts, preserves normal entry edits, and detaches deleted deposits", async () => {
  const created = await call("POST", "/payslips", input);
  expect(created.status).toBe(201);
  const { entryId, id } = await created.json<Payslip>();
  expect((await call("PATCH", `/entries/${entryId}`, { version: 1, amountMinor: 10 })).status).toBe(409);
  const otherEdit = await call("PATCH", `/entries/${entryId}`, { version: 1, amountMinor: 10 }, "bob");
  expect(otherEdit.status).toBe(409);
  expect(await otherEdit.json()).not.toMatchObject({ error: "payslip_deposit_locked" });
  expect((await call("PATCH", `/entries/${entryId}`, { version: 1, notes: "Salary deposit" })).status).toBe(
    200,
  );
  expect((await call("DELETE", `/payslips/${id}/deposit`)).status).toBe(200);
  const list = await call("POST", "/payslips/deposits", { payDate: input.payDate, netMinor: input.netMinor });
  expect(await list.json()).toMatchObject([{ id: entryId, version: 2 }]);
  const stale = await call("POST", "/payslips", {
    ...input,
    fingerprint: "c".repeat(64),
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    deposit: { entryId, version: 1 },
  });
  expect(stale.status).toBe(409);
  expect((await call("PATCH", `/payslips/${id}/deposit`, { entryId, version: 2 })).status).toBe(200);
  expect((await call("DELETE", `/entries/${entryId}?version=2`)).status).toBe(204);
  expect(await (await call("GET", `/payslips/${id}`)).json()).toMatchObject({ entryId: null });
  expect(await env.DB.prepare("SELECT count(*) AS count FROM payslips").first()).toEqual({ count: 1 });
});

it("links an existing deposit and keeps it when its payroll record is removed", async () => {
  const entryId = v7();
  const booked = await call("POST", "/entries", {
    id: entryId,
    kind: "income",
    accountId: "dkk",
    categoryId: "salary",
    date: input.payDate,
    amountMinor: input.netMinor,
    currency: "DKK",
    notes: "Already imported from my bank",
  });
  expect(booked.status).toBe(201);
  const linked = await call("POST", "/payslips", { ...input, deposit: { entryId, version: 1 } });
  expect(linked.status).toBe(201);
  const slip = await linked.json<Payslip>();
  expect(slip.entryId).toBe(entryId);
  expect(await env.DB.prepare("SELECT count(*) AS count FROM entries").first()).toEqual({ count: 1 });
  expect(await (await call("GET", `/entries/${entryId}`)).json()).toMatchObject({
    version: 1,
    notes: "Already imported from my bank",
  });
  expect((await call("DELETE", `/payslips/${slip.id}`, undefined, "bob")).status).toBe(204);
  expect((await call("GET", `/payslips/${slip.id}`)).status).toBe(200);
  expect((await call("DELETE", `/payslips/${slip.id}`)).status).toBe(204);
  expect((await call("GET", `/entries/${entryId}`)).status).toBe(200);
});
