import { payrollPostingLines } from "@shared/payroll-posting";
import { expect, it } from "vitest";

it("keeps tax refunds and pension reversals distinct from deductions", () => {
  expect(
    payrollPostingLines([
      { code: "a_skat", amountMinor: 5000 },
      { code: "a_skat", amountMinor: 100 },
      { code: "a_skat", amountMinor: -300 },
      { code: "employee_pension", amountMinor: -250 },
      { code: "employer_atp", amountMinor: 220 },
      { code: "non_cash", amountMinor: 2000 },
    ]),
  ).toEqual([
    { code: "a_skat", kind: "expense", category: "a_skat", amountMinor: 5100 },
    { code: "a_skat", kind: "income", category: "refund", amountMinor: 300 },
    { code: "employee_pension", kind: "transfer", destination: "pension", reverse: true, amountMinor: 250 },
    { code: "employer_atp", kind: "income", category: "employer", destination: "atp", amountMinor: 220 },
  ]);
});
