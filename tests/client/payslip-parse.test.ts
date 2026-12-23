import { payrollNet } from "@shared/schemas/payslip";
import { expect, it } from "vitest";
import {
  danishMinor,
  normalizeLine,
  type PositionedText,
  parseDanlon,
} from "../../src/client/features/import/payslip-pdf";

const text = (value: string, x: number, y: number, width = value.length * 5): PositionedText => ({
  text: value,
  x,
  y,
  width,
});
const sample = [
  text("Lønperiode: 01.12.2025 - 31.12.2025", 20, 760),
  text("Dispositionsdag: 02.01.2026", 20, 744),
  text("Tekst", 20, 715),
  text("Grundlag", 280, 715),
  text("Sats", 350, 715),
  text("Udbetalt", 400, 715),
  text("Trukket", 470, 715),
  text("Grundløn", 20, 700),
  text("50.000,00", 415, 700),
  text("ATP af løn", 20, 685),
  text("99,00", 500, 685),
  text("Pension (test)", 20, 670),
  text("5.000,00", 485, 670),
  text("AM-indkomst", 20, 655),
  text("44.901,00", 270, 655),
  text("AM-bidrag", 20, 640),
  text("8%", 358, 640),
  text("3.592,00", 485, 640),
  text("A-skat", 20, 625),
  text("9.865,00", 485, 625),
  text("Frokostordning", 20, 610),
  text("350,00", 495, 610),
  text("Til udbetaling", 20, 595),
  text("31.094,00", 415, 595),
  text("År til dato", 300, 410),
  text("A-skat", 20, 390),
  text("79.358,00", 480, 390),
  text("Danløn", 20, 30),
];

it("extracts payment rows in DKK and skips tax bases and repeated totals", () => {
  const parsed = parseDanlon(sample);
  expect(parsed).toMatchObject({
    periodStart: "2025-12-01",
    periodEnd: "2025-12-31",
    payDate: "2026-01-02",
    net: "31.094,00",
  });
  expect(parsed.lines.map(({ code }) => code)).toEqual([
    "gross",
    "employee_atp",
    "employee_pension",
    "am_bidrag",
    "a_skat",
    "lunch",
  ]);
  expect(payrollNet(parsed.lines.map((line) => normalizeLine(line)!))).toBe(3109400);
});

it("requires a classification for an unknown deduction and rejects an incomplete table", () => {
  const parsed = parseDanlon([...sample, text("Test deduction", 20, 605), text("1,23", 501, 605)]);
  expect(parsed.lines.at(-1)).toEqual({ label: "Test deduction", code: "", amount: "1,23", paid: false });
  expect(() => parseDanlon(sample.filter((item) => item.y !== 595))).toThrow(/net pay/);
  expect(() => parseDanlon([])).toThrow(/Danløn/);
  expect(danishMinor("−1.234,56")).toBe(-123456);
  expect(danishMinor("12,345")).toBeUndefined();
});

it("keeps a tax refund in A-skat while adding it to take-home pay", () => {
  const parsed = parseDanlon([...sample, text("A-skat", 20, 602), text("500,00", 433, 602)]);
  const refund = normalizeLine(parsed.lines.at(-1)!);
  expect(refund).toEqual({ code: "a_skat", amountMinor: -50000 });
  expect(payrollNet(parsed.lines.map((line) => normalizeLine(line)!))).toBe(3159400);
});
