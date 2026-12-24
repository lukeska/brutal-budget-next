import { payrollNet } from "@shared/schemas/payslip";
import { expect, it } from "vitest";
import {
  danishMinor,
  normalizeLine,
  type PositionedText,
  parseDanlon,
  parsePayslipPage,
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

it("reconciles an English salary table with split glyphs and repeated withholding rows", () => {
  const parsed = parsePayslipPage([
    text("Net salary available", 30, 661, 93),
    text("27/02/2028", 150, 661),
    ...Array.from("7.809,00dkk", (glyph, index) => text(glyph, 485 + index * 5, 661)),
    text("Salary type", 50, 609),
    text("(+)Amount", 425, 609),
    text("(-)Amount", 495, 609),
    text("Re. February", 50, 579),
    text("2028", 131, 579),
    text("Salary", 50, 569),
    text("10.000,00", 428, 569),
    text("State pension contribution", 50, 560),
    text("300,00", 441, 560),
    text("Pension contribution, section 19A", 50, 550),
    text("600,00", 510, 550),
    text("ATP, employee contributions", 50, 540),
    text("99,00", 515, 540),
    text("Labour market contributions", 50, 530),
    text("792,00", 510, 530),
    text("A-tax (withholding tax)", 50, 520),
    text("800,00", 510, 520),
    text("A-tax (withholding tax)", 50, 510),
    text("200,00", 510, 510),
    text("Total", 50, 450),
    text("10.300,00", 428, 450),
    text("2.491,00", 500, 450),
    text("Employers pension contribution", 50, 400),
    text("300,00", 510, 400),
  ]);
  expect(parsed).toMatchObject({
    periodStart: "2028-02-01",
    periodEnd: "2028-02-29",
    payDate: "2028-02-27",
    net: "7.809,00",
  });
  expect(parsed.lines.map(({ code }) => code)).toEqual([
    "gross",
    "gross",
    "employee_pension",
    "employee_atp",
    "am_bidrag",
    "a_skat",
    "a_skat",
  ]);
  expect(payrollNet(parsed.lines.map((line) => normalizeLine(line)!))).toBe(780900);
});
