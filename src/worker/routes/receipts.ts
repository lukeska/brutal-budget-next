import {
  allocateReceipt,
  RECEIPT_MAX_BYTES,
  type ReceiptDetails,
  type ReceiptResult,
  type ReceiptScan,
  receiptIdSchema,
  receiptMimeSchema,
  receiptSaveSchema,
} from "@shared/schemas/receipt";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { digestsEqual, hmacSha256Hex, sha256Hex } from "../lib/crypto";
import type { AppEnv } from "../lib/env";
import { HttpError } from "../lib/errors";
import { nowIso } from "../lib/time";
import { validate } from "../lib/validate";
import { prepareReceiptExpenses } from "../services/entries";
import {
  ACTIVE_EXPENSE_CATEGORIES,
  categorizeReceipt,
  extractGroqReceipt,
  extractReceipt,
} from "../services/receipt-scan";
import { rememberReceiptVendor } from "../services/vendors";

const BASE64_MAX = Math.ceil(RECEIPT_MAX_BYTES / 3) * 4;
const uploadSchema = z.object({
  mime: receiptMimeSchema,
  base64: z.string().min(1).max(BASE64_MAX),
});

function decodeUpload({ mime, base64 }: z.infer<typeof uploadSchema>) {
  let decoded: string;
  try {
    decoded = atob(base64);
  } catch {
    throw new HttpError(422, "invalid_receipt_file", { message: "Choose a JPEG, PNG, WebP or PDF receipt." });
  }
  if (decoded.length > RECEIPT_MAX_BYTES) {
    throw new HttpError(413, "receipt_too_large", { message: "Choose a receipt up to 4 MiB." });
  }
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  const startsWith = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[index + offset] === byte);
  const matches = {
    "image/jpeg": () => startsWith([0xff, 0xd8, 0xff]),
    "image/png": () => startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "image/webp": () => startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8),
    "application/pdf": () => startsWith([0x25, 0x50, 0x44, 0x46, 0x2d]),
  };
  if (!matches[mime]()) {
    throw new HttpError(422, "invalid_receipt_file", {
      message: "The file doesn't match the selected receipt format.",
    });
  }
  return bytes;
}

function scanProof(secret: string, userId: string, scanId: string, fileDigest: string) {
  return hmacSha256Hex(
    secret,
    "receipt-scan",
    new TextEncoder().encode(JSON.stringify([userId, scanId, fileDigest])),
  );
}

function findReceipt(db: D1Database, fileDigest: string) {
  return db
    .prepare(`SELECT id, merchant, date, currency, total_minor AS totalMinor
    FROM receipts WHERE file_digest = ?1`)
    .bind(fileDigest)
    .first<ReceiptResult>();
}

const paths = ["/receipts", "/receipts/scan"];

export const receiptsRoutes = new Hono<AppEnv>()
  .get("/receipts/status", (c) => c.json({ enabled: c.env.RECEIPTS_ENABLED === "true" }))
  .get("/receipts/:id", validate("param", z.object({ id: receiptIdSchema })), async (c) => {
    const id = c.req.valid("param").id;
    const [receipt, expenses] = await c.env.DB.batch([
      c.env.DB.prepare(
        "SELECT id, merchant, date, currency, total_minor AS totalMinor FROM receipts WHERE id = ?1",
      ).bind(id),
      c.env.DB.prepare(`SELECT e.id, c.name AS categoryName, e.account_amount_minor AS amountMinor, a.currency AS currency
        FROM entries e JOIN accounts a ON a.id = e.account_id LEFT JOIN categories c ON c.id = e.category_id
        WHERE e.receipt_id = ?1 ORDER BY c.name, e.id`).bind(id),
    ]);
    const saved = receipt?.results[0] as ReceiptResult | undefined;
    if (!saved) throw new HttpError(404, "not_found");
    const details: ReceiptDetails = {
      ...saved,
      expenses: (expenses?.results ?? []) as ReceiptDetails["expenses"],
    };
    return c.json(details);
  })
  .on("POST", paths, async (c, next) => {
    if (c.env.RECEIPTS_ENABLED !== "true") throw new HttpError(404, "not_found");
    await next();
  })
  .post(
    "/receipts/scan",
    bodyLimit({
      maxSize: BASE64_MAX + 512,
      onError: (c) => c.json({ error: "receipt_too_large", message: "Choose a receipt up to 4 MiB." }, 413),
    }),
    validate("json", uploadSchema),
    async (c) => {
      const { mime, base64 } = c.req.valid("json");
      const bytes = decodeUpload({ mime, base64 });
      const fileDigest = await sha256Hex(bytes);
      const existing = await findReceipt(c.env.DB, fileDigest);
      if (existing) return c.json<ReceiptScan>({ receipt: existing });

      const { success } = await c.env.RECEIPT_SCAN_RATE_LIMITER.limit({ key: c.var.user.id });
      if (!success) {
        console.info("receipt_scan_rate_limited");
        throw new HttpError(429, "rate_limited", { message: "Too many scans. Try again in a minute." });
      }
      const groqKey = mime === "application/pdf" ? undefined : c.env.GROQ_API_KEY?.trim();
      const extraction =
        mime !== "application/pdf" && groqKey
          ? await extractGroqReceipt(groqKey, mime, base64)
          : await extractReceipt(c.env.AI, mime, base64, c.env.RECEIPT_SCAN_MODEL === "clairic-flash");
      const categorized = await categorizeReceipt(c.env.AI, c.env.DB, extraction, groqKey);
      const scanId = crypto.randomUUID();
      const proof = await scanProof(c.env.AUTH_SECRET, c.var.user.id, scanId, fileDigest);
      return c.json<ReceiptScan>({
        review: { ...extraction, scanId, fileDigest, proof, categorizationFailed: !categorized },
      });
    },
  )
  .post(
    "/receipts",
    bodyLimit({
      maxSize: 384 * 1024,
      onError: (c) =>
        c.json({ error: "receipt_too_large", message: "The reviewed receipt is too large." }, 413),
    }),
    validate("json", receiptSaveSchema),
    async (c) => {
      const body = c.req.valid("json");
      const { AUTH_SECRET, DB } = c.env;
      const proof = await scanProof(AUTH_SECRET, c.var.user.id, body.scanId, body.fileDigest);
      if (!digestsEqual(proof, body.proof)) {
        throw new HttpError(422, "invalid_receipt_scan", {
          message: "Scan the receipt again before saving.",
        });
      }
      const existing = await findReceipt(DB, body.fileDigest);
      if (existing) return c.json(existing);
      const allocation = allocateReceipt(body.items, body.basketDiscountMinor, body.totalMinor);
      if (!allocation.ok) throw new HttpError(422, "receipt_unbalanced", { message: allocation.message });
      const categories = [...new Set(body.items.map((item) => item.categoryId))];
      const now = nowIso();
      const expenses = await prepareReceiptExpenses(DB, c.var.user.id, body, allocation.totals, now);
      try {
        await DB.batch([
          // A stale account or any stale category (including zero-value lines) makes merchant NULL.
          // Its NOT NULL constraint aborts the same transaction that inserts all the expenses.
          DB.prepare(`INSERT INTO receipts (id, file_digest, merchant, date, currency, total_minor, created_at)
            SELECT ?1, ?2, CASE WHEN EXISTS (
              SELECT 1 FROM accounts WHERE id = ?8 AND archived_at IS NULL AND currency = ?5
            ) AND (
              SELECT COUNT(*) ${ACTIVE_EXPENSE_CATEGORIES} AND c.id IN (SELECT value FROM json_each(?9))
            ) = json_array_length(?9) THEN ?3 END, ?4, ?5, ?6, ?7`).bind(
            body.scanId,
            body.fileDigest,
            body.merchant,
            body.date,
            body.currency,
            body.totalMinor,
            now,
            body.accountId,
            JSON.stringify(categories),
          ),
          ...expenses,
          rememberReceiptVendor(DB, body.merchant, now),
        ]);
      } catch (error) {
        const winner = await findReceipt(DB, body.fileDigest);
        if (winner) return c.json(winner);
        if (/NOT NULL constraint failed: receipts\.merchant/i.test(String(error))) {
          throw new HttpError(409, "receipt_references_changed", {
            message: "An account or category changed. Check your selections and try again.",
          });
        }
        console.error("receipt_save_failed");
        throw new HttpError(500, "receipt_save_failed", { message: "Couldn't save the receipt. Try again." });
      }
      return c.json<ReceiptResult>(
        {
          id: body.scanId,
          merchant: body.merchant,
          date: body.date,
          currency: body.currency,
          totalMinor: body.totalMinor,
        },
        201,
      );
    },
  );
