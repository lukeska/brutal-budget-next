import { isoDate } from "@shared/schemas/entry";
import type { PayrollCode } from "@shared/schemas/payslip";

export interface PositionedText {
  text: string;
  x: number;
  y: number;
  width: number;
}
export interface ReviewLine {
  label: string;
  code: PayrollCode | "";
  amount: string;
  paid: boolean;
}
export interface PayslipPreview {
  periodStart: string;
  periodEnd: string;
  payDate: string;
  net: string;
  lines: ReviewLine[];
}

const DATE = /\b(\d{2})\.(\d{2})\.(\d{4})\b/g;

function dates(text: string) {
  return Array.from(text.matchAll(DATE), ([, day, month, year]) => `${year}-${month}-${day}`);
}

export function danishMinor(value: string): number | undefined {
  const text = value.replace(/[\u2212]/g, "-").replace(/\s/g, "");
  if (!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(text)) return;
  const [whole, fraction = ""] = text.replace(/\./g, "").split(",");
  const minor = Number(whole) * 100 + (text.startsWith("-") ? -1 : 1) * Number(fraction.padEnd(2, "0"));
  if (Number.isSafeInteger(minor)) return minor;
}

export function danishAmount(minor: number): string {
  return `${minor < 0 ? "-" : ""}${Math.floor(Math.abs(minor) / 100)},${String(Math.abs(minor) % 100).padStart(2, "0")}`;
}

function classify(label: string): PayrollCode | "" {
  const name = label.toLowerCase();
  if (/^(grundløn|fast løn|timeløn|månedsløn|bonus|overtid)/.test(name)) return "gross";
  if (/^am[- ]?bidrag\b/.test(name)) return "am_bidrag";
  if (/^a[- ]?skat\b/.test(name)) return "a_skat";
  if (/arbejdsgiver|firmaets/.test(name)) {
    if (/\batp\b/.test(name)) return "employer_atp";
    if (/pension/.test(name)) return "employer_pension";
  }
  if (/^atp\b/.test(name)) return "employee_atp";
  if (/^pension\b/.test(name)) return "employee_pension";
  if (/^frokostordning\b/.test(name)) return "lunch";
  return "";
}

/** Use the printed column to preserve refunds and reversals in the normalized reporting amounts. */
export function normalizeLine({ code, amount, paid }: ReviewLine) {
  const minor = danishMinor(amount);
  if (!code || minor === undefined) return;
  const nonCash = code === "employer_pension" || code === "employer_atp" || code === "non_cash";
  return { code, amountMinor: nonCash || paid === (code === "gross") ? minor : -minor };
}

export function parseDanlon(items: PositionedText[]): PayslipPreview {
  const rows: PositionedText[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    if (!item.text.trim()) continue;
    const row = rows.at(-1);
    if (row?.[0] && Math.abs(item.y - row[0].y) <= 2.5) row.push(item);
    else rows.push([item]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  const text = rows.map((row) => row.map((item) => item.text).join(" "));
  if (!text.some((row) => /danløn/i.test(row))) throw new Error("Choose a text-based Danløn payslip PDF.");

  const [periodStart, periodEnd] = dates(text.find((row) => /lønperiode/i.test(row)) ?? "");
  const [payDate] = dates(text.find((row) => /dispositionsdag/i.test(row)) ?? "");
  if (
    !periodStart ||
    !periodEnd ||
    !payDate ||
    ![periodStart, periodEnd, payDate].every((date) => isoDate.safeParse(date).success)
  ) {
    throw new Error("The Danløn layout could not be read. The pay period or payment date is missing.");
  }

  const header = text.findIndex(
    (row) => /grundlag/i.test(row) && /udbetalt/i.test(row) && /trukket/i.test(row),
  );
  const heading = (name: string) => rows[header]?.find((item) => item.text.trim().toLowerCase() === name);
  const basis = heading("grundlag");
  const rate = heading("sats");
  const paid = heading("udbetalt");
  const deducted = heading("trukket");
  if (!basis || !rate || !paid || !deducted) throw new Error("The Danløn payment table could not be read.");
  const labelsEnd = basis.x - 6;
  // Monetary values are right-aligned, while the column titles sit near the left of each number's right edge.
  const cashStart = paid.x;
  const deductionsStart = deducted.x;
  const lines: ReviewLine[] = [];

  for (const row of rows.slice(header + 1)) {
    const label = row
      .filter((item) => item.x < labelsEnd)
      .map((item) => item.text)
      .join(" ")
      .trim();
    if (/^(ferieregnskab|saldo)\b/i.test(label)) break;
    const amount = (columnPaid: boolean) =>
      row
        .filter((item) => {
          const right = item.x + item.width;
          return right >= cashStart && right < deductionsStart === columnPaid;
        })
        .map((item) => item.text.trim())
        .join("");
    const paidValue = amount(true);
    const deductedValue = amount(false);
    if (/^til udbetaling\b/i.test(label)) {
      if (danishMinor(paidValue) === undefined || !lines.length) break;
      return { periodStart, periodEnd, payDate, net: paidValue, lines };
    }
    for (const [isPaid, value] of [
      [true, paidValue],
      [false, deductedValue],
    ] as const) {
      if (!value) continue;
      const code = classify(label);
      lines.push({
        label: label || "Unlabelled amount",
        code: danishMinor(value) === undefined ? "" : code,
        amount: value,
        paid: isPaid,
      });
    }
  }
  throw new Error("The Danløn payment table is incomplete. Check that the PDF includes net pay.");
}

export async function previewPayslip(file: File) {
  if (file.size > 10 * 1024 * 1024) throw new Error("Choose a PDF smaller than 10 MB.");
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0, 5)).startsWith("%PDF-")) throw new Error("Choose a PDF file.");
  const [pdfjs, worker, digest] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    crypto.subtle.digest("SHA-256", bytes),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const loading = pdfjs.getDocument({ data: bytes, useWasm: false, useSystemFonts: false });
  try {
    const doc = await loading.promise.catch(() => {
      throw new Error("The PDF is unreadable or password-protected.");
    });
    if (doc.numPages > 10) throw new Error("Choose a single payslip PDF with at most ten pages.");
    const candidates: PayslipPreview[] = [];
    let parseError: unknown;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      const positioned = items.flatMap((item) =>
        "str" in item
          ? [
              {
                text: item.str,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width,
              },
            ]
          : [],
      );
      try {
        candidates.push(parseDanlon(positioned));
      } catch (error) {
        parseError ??= error;
      }
      page.cleanup();
    }
    if (candidates.length > 1)
      throw new Error("This file contains multiple payslips. Choose one payslip at a time.");
    const preview = candidates[0];
    if (!preview) throw parseError ?? new Error("No supported payslip was found.");
    const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
    return { preview, fingerprint };
  } finally {
    await loading.destroy();
  }
}
