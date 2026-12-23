import { env } from "cloudflare:workers";
import type { ReceiptDetails, ReceiptResult, ReceiptSave, ReceiptScan } from "@shared/schemas/receipt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/worker/app";
import { sha256Hex } from "../../src/worker/lib/crypto";
import { accountBalances } from "../../src/worker/services/entries";

const app = createApp();
const DB = env.DB;
const origin = "https://app.test";
const now = new Date().toISOString();
const token = "receipt-session";
const userId = "receipt-partner";
const upload = { mime: "application/pdf", base64: btoa("%PDF-1.7\nSynthetic receipt fixture") };

const run = vi.fn(async (model: string): Promise<unknown> => {
  if (model === "@cf/cloudflare/clairic") {
    return {
      answers: {
        merchant: { value: "Market" },
        date: { value: "2026-10-01" },
        currency: { value: "EUR" },
        total: { value: "42,80" },
        basketDiscount: { value: null },
        hasBasketDiscount: { value: false },
        itemCount: { value: 2 },
        items: {
          value: [
            { label: "APPLES 1,2 KG", amount: "36,10", discount: 2 },
            { label: "SOAP", amount: 8.7, discount: null, hasDiscount: false },
          ],
        },
      },
    };
  }
  return { choices: [{ message: { content: JSON.stringify({ categories: [2, 1] }) } }] };
});

const limit = vi.fn(async () => ({ success: true }));
function call(
  method: string,
  path: string,
  body?: unknown,
  enabled = "true",
  signedIn = true,
  requestOrigin = origin,
  groqKey?: string,
) {
  return app.request(
    `${origin}/api/receipts${path}`,
    {
      method,
      headers: {
        origin: requestOrigin,
        "content-type": "application/json",
        ...(signedIn ? { cookie: `__Host-bb_session=${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    {
      ...env,
      DB,
      AUTH_SECRET: env.AUTH_SECRET,
      RECEIPTS_ENABLED: enabled,
      RECEIPT_SCAN_RATE_LIMITER: { limit },
      AI: { run } as unknown as Ai,
      GROQ_API_KEY: groqKey,
    },
  );
}

afterEach(() => vi.restoreAllMocks());

beforeEach(async () => {
  run.mockClear();
  limit.mockClear();
  await DB.batch([
    ...[
      "entries",
      "receipts",
      "sessions",
      "accounts",
      "categories WHERE parent_id IS NOT NULL",
      "categories",
      "household",
      "users",
    ].map((table) => DB.prepare(`DELETE FROM ${table}`)),
    DB.prepare(
      "INSERT INTO household (id, base_currency, timezone, argon_params, created_at) VALUES (1, 'EUR', 'Europe/Rome', '{}', ?)",
    ).bind(now),
    DB.prepare(
      "INSERT INTO users (id, email, name, salt, verifier, created_at, updated_at) VALUES (?, 'scan@example.test', 'Partner', 's', 'v', ?2, ?2)",
    ).bind(userId, now),
    DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, created_at, last_used_at, expires_at) VALUES (?, ?, ?3, ?3, ?)",
    ).bind(await sha256Hex(token), userId, now, new Date(Date.now() + 86_400_000).toISOString()),
    DB.prepare(
      "INSERT INTO accounts (id, name, currency, opening_minor, created_at, updated_at) VALUES ('joint', 'Joint', 'EUR', 10000, ?1, ?1), ('usd', 'USD card', 'USD', 0, ?1, ?1)",
    ).bind(now),
    DB.prepare(`INSERT INTO categories (id, type, parent_id, name, icon, colour, created_at, updated_at)
      VALUES ('shopping', 'expense', NULL, 'Shopping', 'IconCoffee', '#ef4444', ?1, ?1),
             ('food', 'expense', 'shopping', 'Food', 'IconCoffee', NULL, ?1, ?1),
             ('cleaning', 'expense', 'shopping', 'Cleaning', 'IconCoffee', NULL, ?1, ?1)`).bind(now),
  ]);
});

async function scan(): Promise<ReceiptSave> {
  const response = await call("POST", "/scan", upload);
  expect(response.status, await response.clone().text()).toBe(200);
  const result = await response.json<ReceiptScan>();
  if (!("review" in result)) throw new Error("Expected a receipt review");
  expect(result.review.items).toMatchObject([
    { amountMinor: 3610, discountMinor: 200, categoryId: "food" },
    { amountMinor: 870, discountMinor: 0, categoryId: "cleaning" },
  ]);
  expect(result.review.basketDiscountMinor).toBe(0);
  return { ...result.review, accountId: "joint" } as ReceiptSave;
}

it("debits the account once across concurrent saves, retries and a repeated upload", async () => {
  const input = await scan();
  expect(limit).toHaveBeenCalledWith({ key: userId });
  const secondScan = await scan();
  const results = await Promise.all([call("POST", "", input), call("POST", "", secondScan)]);
  expect(results.map((response) => response.status).sort()).toEqual([200, 201]);
  const saved = await results[0]?.json<ReceiptResult>();
  const replay = await call("POST", "", input);
  expect(await replay.json()).toEqual(saved);
  const duplicate = await call("POST", "/scan", upload);
  expect(await duplicate.json()).toEqual({ receipt: saved });
  expect(run).toHaveBeenCalledTimes(4);
  expect(await accountBalances(DB)).toMatchObject({ joint: 5720 });
  const details = await (await call("GET", `/${saved?.id}`)).json<ReceiptDetails>();
  expect(details.expenses).toMatchObject([
    { categoryName: "Cleaning", amountMinor: 870 },
    { categoryName: "Food", amountMinor: 3410 },
  ]);
  expect(
    await DB.prepare("SELECT COUNT(*) AS count FROM entries WHERE receipt_id = ?")
      .bind(saved?.id)
      .first("count"),
  ).toBe(2);
  const posted = await DB.prepare("SELECT vendor FROM entries WHERE receipt_id = ? ORDER BY id")
    .bind(saved?.id)
    .all<{ vendor: string }>();
  expect(posted.results).toEqual([{ vendor: input.merchant }, { vendor: input.merchant }]);
  expect(await DB.prepare("SELECT name FROM vendors").first("name")).toBe(input.merchant);
});

it("keeps the ledger untouched after scanning and rejects invalid reviews atomically", async () => {
  const input = await scan();
  expect(await accountBalances(DB)).toMatchObject({ joint: 10000 });
  expect((await call("POST", "", { ...input, accountId: "usd" })).status).toBe(422);
  expect((await call("POST", "", { ...input, totalMinor: 4279 })).status).toBe(422);
  expect((await call("POST", "", { ...input, fileDigest: "a".repeat(64) })).status).toBe(422);
  await DB.prepare("UPDATE categories SET archived_at = ? WHERE id = 'shopping'").bind(now).run();
  expect((await call("POST", "", input)).status).toBe(409);
  expect(await DB.prepare("SELECT COUNT(*) FROM receipts").first("COUNT(*)")).toBe(0);
  expect(await DB.prepare("SELECT COUNT(*) FROM entries").first("COUNT(*)")).toBe(0);
});

it("blocks disabled scans, invalid files, missing sessions and foreign origins before model calls", async () => {
  expect((await call("POST", "/scan", upload, "false")).status).toBe(404);
  expect((await call("POST", "/scan", upload, "true", false)).status).toBe(401);
  expect((await call("POST", "/scan", upload, "true", true, "https://other.test")).status).toBe(403);
  expect((await call("POST", "/scan", { ...upload, mime: "image/png" })).status).toBe(422);
  expect(run).not.toHaveBeenCalled();
});

it("flags a repeated run for review while preserving the original rows", async () => {
  const row = { label: "Pastry", amount: 7, discount: null, hasDiscount: false };
  run.mockResolvedValueOnce({
    answers: {
      merchant: { value: "Market" },
      date: { value: null },
      currency: { value: "EUR" },
      total: { value: "21,00" },
      basketDiscount: { value: null },
      hasBasketDiscount: { value: false },
      itemCount: { value: 3 },
      items: { value: [row, row, row] },
    },
  });
  const response = await call("POST", "/scan", upload);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    review: {
      date: null,
      incomplete: true,
      items: Array.from({ length: 3 }, () => ({ label: row.label, amountMinor: 700, discountMinor: 0 })),
    },
  });
});

const photo = { mime: "image/jpeg", base64: btoa("\xff\xd8\xffsynthetic") };
const scanWithGroq = (file: typeof photo) =>
  call("POST", "/scan", file, "true", true, origin, "test-groq-key");

it("uses Groq for photos, then categorizes and saves integer minor units with the existing flow", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    // Constructing the real Worker request also validates compatibility-gated fetch options.
    const request = new Request(input, init);
    expect(request.redirect).toBe("manual");
    const body = await request.json<{ messages: { role: string; content: string }[] }>();
    if (body.messages[0]?.role === "system") {
      expect(JSON.parse(body.messages[1]?.content ?? "")).toEqual({
        merchant: "Market",
        items: ["APPLES 1,2 KG", "SOAP"],
        categories: [
          { number: 1, name: "Shopping > Cleaning" },
          { number: 2, name: "Shopping > Food" },
          { number: 3, name: "Shopping" },
        ],
      });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ categories: [2, 1] }) } }],
      });
    }
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              merchant: "Market",
              date: "2026-10-01",
              currency: "EUR",
              total: 42.8,
              basket_discount: null,
              items: [
                { label: "APPLES 1,2 KG", line_price: 36.1, item_discount: "2,00" },
                { label: "SOAP", line_price: "8,70", item_discount: null },
              ],
            }),
          },
        },
      ],
    });
  });
  const response = await scanWithGroq(photo);
  expect(response.status, await response.clone().text()).toBe(200);
  const result = await response.json<ReceiptScan>();
  if (!("review" in result)) throw new Error("Expected a receipt review");
  expect(result.review).toMatchObject({
    totalMinor: 4280,
    basketDiscountMinor: 0,
    incomplete: false,
    categorizationFailed: false,
    items: [
      { amountMinor: 3610, discountMinor: 200, categoryId: "food" },
      { amountMinor: 870, discountMinor: 0, categoryId: "cleaning" },
    ],
  });
  const [url, request] = fetch.mock.calls[0] ?? [];
  expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
  expect(new Headers(request?.headers).get("Authorization")).toBe("Bearer test-groq-key");
  expect(JSON.parse(String(request?.body))).toMatchObject({
    model: "qwen/qwen3.8-27b",
    messages: [
      { content: [expect.any(Object), { image_url: { url: `data:image/jpeg;base64,${photo.base64}` } }] },
    ],
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
    model: "openai/gpt-oss-20b",
    reasoning_effort: "low",
    response_format: {
      type: "json_schema",
      json_schema: { strict: true, schema: { required: ["categories"], additionalProperties: false } },
    },
  });
  expect(run).not.toHaveBeenCalled();
  expect((await call("POST", "", { ...result.review, accountId: "joint" })).status).toBe(201);
  expect(await accountBalances(DB)).toMatchObject({ joint: 5720 });
});

it.each([true, false])(
  "preserves the Groq photo review when category fallback success is %s",
  async (fallback) => {
    run.mockResolvedValueOnce(
      fallback ? { choices: [{ message: { content: JSON.stringify({ categories: [2] }) } }] } : {},
    );
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  merchant: "Market",
                  date: "2026-10-01",
                  currency: "EUR",
                  total: 4.2,
                  basket_discount: null,
                  items: [{ label: "APPLES", line_price: 4.2, item_discount: null }],
                }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const response = await scanWithGroq(photo);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      review: {
        totalMinor: 420,
        categorizationFailed: !fallback,
        items: [{ label: "APPLES", amountMinor: 420, categoryId: fallback ? "food" : null }],
      },
    });
  },
);

it("keeps PDFs on Clairic even when a Groq key is configured", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  expect((await scanWithGroq(upload)).status).toBe(200);
  expect(fetch).not.toHaveBeenCalled();
  expect(run.mock.calls[0]?.[0]).toBe("@cf/cloudflare/clairic");
});

it("reports the Groq usage limit without falling back to another provider", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 429 }));
  const response = await scanWithGroq(photo);
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ error: "receipt_provider_rate_limited" });
  expect(run).not.toHaveBeenCalled();
});

it("rejects a provider redirect without sending the receipt or token to the redirect target", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(null, { status: 307, headers: { Location: "https://example.test/redirect" } }),
    );
  const response = await scanWithGroq(photo);
  expect(response.status).toBe(502);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    "https://api.groq.com/openai/v1/chat/completions",
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(run).not.toHaveBeenCalled();
});
