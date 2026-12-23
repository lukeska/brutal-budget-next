import type { DepositCandidate, Payslip } from "@shared/schemas/payslip";
import { useQuery } from "@tanstack/react-query";
import { api, apiFetch } from "../../lib/api";

export const payslipsKey = ["payslips"] as const;
export const findDeposits = (payDate: string, netMinor: number, ownerId: string) =>
  api.post<DepositCandidate[]>("/api/payslips/deposits", { payDate, netMinor, ownerId });

export function usePayroll(ownerId: string, year: number) {
  return useQuery({
    queryKey: [...payslipsKey, ownerId, "year", year],
    queryFn: ({ signal }) => apiFetch<Payslip[]>("GET", `/api/payslips?year=${year}`, undefined, signal),
    gcTime: 0,
  });
}

export function usePayslip(ownerId: string, id: string) {
  return useQuery({
    queryKey: [...payslipsKey, ownerId, "detail", id],
    queryFn: ({ signal }) => apiFetch<Payslip>("GET", `/api/payslips/${id}`, undefined, signal),
    gcTime: 0,
  });
}
