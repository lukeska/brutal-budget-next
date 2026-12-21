import { MAX_ABS_MINOR } from "@shared/money";
import { z } from "zod";
import { currencyCode, isoDate } from "./entry";

export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
export const RECEIPT_MAX_ITEMS = 250;
export const RECEIPT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const receiptMimeSchema = z.enum(RECEIPT_MIME_TYPES);
export const receiptIdSchema = z.uuid();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const minor = z.number().int().min(0).max(MAX_ABS_MINOR);
const categoryId = z.string().min(1).max(64);

const reviewedItem = z.object({
  label: z.string().trim().min(1).max(200),
  amountMinor: minor,
  discountMinor: minor,
  categoryId,
});

export const receiptSaveSchema = z.object({
  scanId: receiptIdSchema,
  fileDigest: digest,
  proof: digest,
  merchant: z.string().trim().min(1).max(200),
  date: isoDate,
  currency: currencyCode,
  totalMinor: minor.min(1),
  basketDiscountMinor: minor,
  items: z.array(reviewedItem).min(1).max(RECEIPT_MAX_ITEMS),
  accountId: z.string().min(1).max(64),
});
export type ReceiptSave = z.infer<typeof receiptSaveSchema>;

export type ReceiptItem = {
  label: string;
  amountMinor: number | null;
  discountMinor: number | null;
  categoryId: string | null;
};

export type ReceiptReview = {
  scanId: string;
  fileDigest: string;
  proof: string;
  merchant: string | null;
  date: string | null;
  currency: z.infer<typeof currencyCode> | null;
  totalMinor: number | null;
  basketDiscountMinor: number | null;
  items: ReceiptItem[];
  incomplete: boolean;
  categorizationFailed: boolean;
};

export type ReceiptResult = Pick<ReceiptSave, "merchant" | "date" | "currency" | "totalMinor"> & {
  id: string;
};

export type ReceiptDetails = ReceiptResult & {
  expenses: {
    id: string;
    categoryName: string | null;
    amountMinor: number;
    currency: ReceiptResult["currency"];
  }[];
};

export type ReceiptScan = { receipt: ReceiptResult } | { review: ReceiptReview };

type Allocation =
  | { ok: false; message: string }
  | { ok: true; basketShares: number[]; totals: Map<string, number> };

export function allocateReceipt(
  items: ReceiptItem[],
  basketDiscount: number | null,
  total: number | null,
): Allocation {
  if (!items.length) return { ok: false, message: "Add at least one receipt item." };
  if (total === null || total <= 0 || basketDiscount === null) {
    return { ok: false, message: "Enter the printed total and basket discount." };
  }
  const net: number[] = [];
  for (const item of items) {
    if (item.amountMinor === null || item.discountMinor === null) {
      return { ok: false, message: "Fill in unreadable item amounts and discounts." };
    }
    if (item.discountMinor > item.amountMinor) {
      return { ok: false, message: "An item discount exceeds the item amount." };
    }
    net.push(item.amountMinor - item.discountMinor);
  }
  const subtotal = net.reduce((sum, amount) => sum + amount, 0);
  if (subtotal - basketDiscount !== total) {
    return { ok: false, message: "Items and discounts must add up to the printed total." };
  }
  // Use exact products because multiplying two minor-unit amounts can exceed safe integers.
  const shares = net.map((amount, index) => {
    const product = BigInt(amount) * BigInt(basketDiscount);
    return { index, minor: Number(product / BigInt(subtotal)), remainder: product % BigInt(subtotal) };
  });
  const leftover = basketDiscount - shares.reduce((sum, share) => sum + share.minor, 0);
  const ranked = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const share of ranked.slice(0, leftover)) share.minor++;

  const totals = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const amount = (net[index] ?? 0) - (shares[index]?.minor ?? 0);
    if (item.categoryId && amount > 0) {
      totals.set(item.categoryId, (totals.get(item.categoryId) ?? 0) + amount);
    }
  }
  return { ok: true, basketShares: shares.map((share) => share.minor), totals };
}
