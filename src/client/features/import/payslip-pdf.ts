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

function groupRows(items: PositionedText[]) {
  const rows: PositionedText[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    if (!item.text.trim()) continue;
    const row = rows.at(-1);
    if (row?.[0] && Math.abs(item.y - row[0].y) <= 2.5) row.push(item);
    else rows.push([item]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

export function parseDanlon(items: PositionedText[]): PayslipPreview {
  const rows = groupRows(items);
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

// This layout emits individual glyphs for amounts and sometimes draws headings more than once.
function joinFragments(row: PositionedText[]): PositionedText[] {
  const joined: PositionedText[] = [];
  const seen = new Set<string>();
  for (const { text, x, width } of row) {
    const key = `${x}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const last = joined.at(-1);
    if (last && x - (last.x + last.width) < 3.5) {
      last.text += text;
      last.width = Math.max(last.width, x + width - last.x);
    } else {
      joined.push({ text, x, width, y: row[0]?.y ?? 0 });
    }
  }
  return joined;
}

const ENGLISH_MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function englishCode(label: string): PayrollCode | "" {
  if (
    /^(salary\b|research fellows\/candidates\/research\b|pensionable salary supplement\b|state pension contribution\b)/i.test(
      label,
    )
  )
    return "gross";
  if (/^labou?r market contributions?\b/i.test(label)) return "am_bidrag";
  if (/^a-tax\b/i.test(label)) return "a_skat";
  if (/^atp,? employee contributions?\b/i.test(label)) return "employee_atp";
  if (/^pension contribution\b/i.test(label)) return "employee_pension";
  return "";
}

/** Reads the current payment table. Later pension pages repeat contributions from this table. */
export function parsePayslipPage(items: PositionedText[]): PayslipPreview {
  const rows = groupRows(items).map(joinFragments);
  const text = rows.map((row) => row.map((item) => item.text).join(" "));
  const header = rows.findIndex((row) =>
    ["Salary type", "(+)Amount", "(-)Amount"].every((label) => row.some((item) => item.text === label)),
  );
  const netIndex = text.findIndex((line) => /^net salary available\b/i.test(line));
  if (header < 0 || netIndex < 0) return parseDanlon(items);

  const [, day, month, year] = /\b(\d{2})\/(\d{2})\/(\d{4})\b/.exec(text[netIndex] ?? "") ?? [];
  const payDate = `${year}-${month}-${day}`;
  const [, monthName, periodYear] =
    text
      .slice(header + 1)
      .map((line) => /^re\.\s+([a-z]+)\s+(\d{4})\s*$/i.exec(line))
      .find(Boolean) ?? [];
  const periodMonth = ENGLISH_MONTHS.indexOf(monthName?.toLowerCase() ?? "") + 1;
  const monthText = String(periodMonth).padStart(2, "0");
  const periodStart = `${periodYear}-${monthText}-01`;
  if (!isoDate.safeParse(payDate).success || !isoDate.safeParse(periodStart).success) {
    throw new Error("The pay period or payment date could not be read from this payslip.");
  }
  const daysInMonth = new Date(Date.UTC(Number(periodYear), periodMonth, 0)).getUTCDate();
  const periodEnd = `${periodYear}-${monthText}-${daysInMonth}`;
  const net =
    rows[netIndex]
      ?.at(-1)
      ?.text.replace(/\s*dkk$/i, "")
      .trim() ?? "";
  const salary = rows[header]?.find((item) => item.text === "Salary type");
  const paid = rows[header]?.find((item) => item.text === "(+)Amount");
  const deducted = rows[header]?.find((item) => item.text === "(-)Amount");
  if (!salary || !paid || !deducted || danishMinor(net) === undefined) {
    throw new Error("The payment table or net salary could not be read from this payslip.");
  }

  const lines: ReviewLine[] = [];
  for (const row of rows.slice(header + 1)) {
    if (/^total$/i.test(row[0]?.text ?? "")) {
      if (lines.length > 0) return { periodStart, periodEnd, payDate, net, lines };
      break;
    }
    const label = row
      .filter((item) => item.x >= salary.x - 2 && item.x < paid.x && item.x + item.width < paid.x)
      .filter((item) => danishMinor(item.text) === undefined)
      .map((item) => item.text)
      .join(" ")
      .trim();
    for (const item of row) {
      const right = item.x + item.width;
      if (right < paid.x || danishMinor(item.text) === undefined) continue;
      lines.push({
        label: label || "Unlabelled amount",
        code: englishCode(label),
        amount: item.text,
        paid: right < deducted.x,
      });
    }
  }
  throw new Error("The payment table is incomplete. Check that the PDF includes the salary totals.");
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
        candidates.push(parsePayslipPage(positioned));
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
