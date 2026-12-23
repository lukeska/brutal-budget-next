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
    ...["payslips", "entries", "sessions", "accounts", "categories", "users", "household"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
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
