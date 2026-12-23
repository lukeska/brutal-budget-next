import { MAX_ABS_MINOR } from "@shared/money";
import { z } from "zod";
import { isoDate } from "./entry";

export const payrollLabels = {
  gross: "Gross pay",
  a_skat: "A-skat",
  am_bidrag: "AM-bidrag",
  employee_pension: "Employee pension",
  employee_atp: "Employee ATP",
  employer_pension: "Employer pension",
  employer_atp: "Employer ATP",
  lunch: "Lunch plan",
  other_deduction: "Other deduction",
  non_cash: "Non-cash benefit",
} as const;

export type PayrollCode = keyof typeof payrollLabels;
export const payrollCodes = Object.keys(payrollLabels) as PayrollCode[];
const amount = z.number().int().min(-MAX_ABS_MINOR).max(MAX_ABS_MINOR);
export const payrollLineSchema = z.strictObject({ code: z.enum(payrollCodes), amountMinor: amount });
export type PayrollLine = z.infer<typeof payrollLineSchema>;

export function cashEffect({ code, amountMinor }: PayrollLine): number {
  if (code === "employer_pension" || code === "employer_atp" || code === "non_cash") return 0;
  return code === "gross" ? amountMinor : -amountMinor;
}

export const payrollNet = (lines: PayrollLine[]) => lines.reduce((net, line) => net + cashEffect(line), 0);

const ref = z.string().min(1).max(64);
export const depositLink = z.strictObject({ entryId: ref, version: z.number().int().positive() });
const depositCreate = z.strictObject({ accountId: ref, categoryId: ref.optional() });
const pensionDestination = z.union([
  z.strictObject({ accountId: ref }),
  z.strictObject({ name: z.string().trim().min(1).max(80) }),
]);
export const payrollAccountsSchema = z.strictObject({
  pension: pensionDestination.optional(),
  atp: pensionDestination.optional(),
});
export type PayrollAccounts = z.infer<typeof payrollAccountsSchema>;
export const payrollUpgradeSchema = z.strictObject({
  posting: payrollAccountsSchema,
  deposit: z.union([depositLink, z.strictObject({ accountId: ref })]).optional(),
});
export const depositSearch = z.strictObject({ payDate: isoDate, netMinor: amount.positive() });
export const payslipDepositSearch = depositSearch.extend({ ownerId: ref.optional() });

export const payslipSaveSchema = z
  .strictObject({
    ownerId: ref,
    importerId: ref.optional(),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    periodStart: isoDate,
    periodEnd: isoDate,
    ...depositSearch.shape,
    lines: z.array(payrollLineSchema).min(1).max(50),
    reviewedIds: z.array(z.uuid()).max(50).default([]),
    reviewedPartnerMatches: z.boolean().optional(),
    deposit: z.union([depositLink, depositCreate]),
    posting: payrollAccountsSchema.optional(),
  })
  .superRefine((slip, ctx) => {
    if (slip.periodStart > slip.periodEnd) {
      ctx.addIssue({ code: "custom", path: ["periodEnd"], message: "Pay period ends before it starts" });
    }
    if (!slip.lines.some((line) => line.code === "gross") || payrollNet(slip.lines) !== slip.netMinor) {
      ctx.addIssue({
        code: "custom",
        path: ["lines"],
        message: "Payroll lines must include gross pay and add up to net pay",
      });
    }
  });

export type PayslipSave = z.infer<typeof payslipSaveSchema>;
export interface Payslip {
  id: string;
  ownerId: string;
  ownerName: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  netMinor: number;
  entryId: string | null;
  postingId?: string;
  lines: PayrollLine[];
}

export interface DepositCandidate {
  id: string;
  version: number;
  date: string;
  account: string;
  category: string;
}
