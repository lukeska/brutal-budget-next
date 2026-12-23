import type { PayrollCode, PayrollLine } from "./schemas/payslip";

export const payrollCategories = {
  salary: { name: "Salary", type: "income" },
  employer: { name: "Employer pension contribution", type: "income" },
  refund: { name: "Tax refunds", type: "income" },
  taxes: { name: "Taxes", type: "expense" },
  a_skat: { name: "A-skat", type: "expense", child: true },
  am_bidrag: { name: "AM-bidrag", type: "expense", child: true },
  deductions: { name: "Payroll deductions", type: "expense" },
  adjustment: { name: "Payroll corrections", type: "expense" },
  reimbursement: { name: "Payroll reimbursements", type: "income" },
} as const;

export type PayrollCategory = keyof typeof payrollCategories;
type Destination = "pension" | "atp";
type PostingLine = { code: PayrollCode; amountMinor: number } & (
  | { kind: "income" | "expense"; category: PayrollCategory; destination?: Destination }
  | { kind: "transfer"; destination: Destination; reverse: boolean }
);

export function payrollPostingLines(lines: PayrollLine[]): PostingLine[] {
  const grouped = new Map<string, PayrollLine>();
  for (const { code, amountMinor } of lines) {
    const key = `${code}/${Math.sign(amountMinor)}`;
    const current = grouped.get(key);
    if (current) current.amountMinor += amountMinor;
    else grouped.set(key, { code, amountMinor });
  }
  return [...grouped.values()].flatMap(({ code, amountMinor: signed }): PostingLine[] => {
    if (signed === 0 || code === "non_cash") return [];
    const line = { code, amountMinor: Math.abs(signed) };
    switch (code) {
      case "gross":
        return [
          signed > 0
            ? { ...line, kind: "income", category: "salary" }
            : { ...line, kind: "expense", category: "adjustment" },
        ];
      case "employee_pension":
      case "employee_atp":
        return [
          {
            ...line,
            kind: "transfer",
            destination: code === "employee_atp" ? "atp" : "pension",
            reverse: signed < 0,
          },
        ];
      case "employer_pension":
      case "employer_atp":
        return [
          {
            ...line,
            ...(signed > 0
              ? ({ kind: "income", category: "employer" } as const)
              : ({ kind: "expense", category: "adjustment" } as const)),
            destination: code === "employer_atp" ? "atp" : "pension",
          },
        ];
      case "am_bidrag":
      case "a_skat":
        return [
          signed > 0
            ? { ...line, kind: "expense", category: code }
            : { ...line, kind: "income", category: "refund" },
        ];
      default:
        return [
          signed > 0
            ? { ...line, kind: "expense", category: "deductions" }
            : { ...line, kind: "income", category: "reimbursement" },
        ];
    }
  });
}
