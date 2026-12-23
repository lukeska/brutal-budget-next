import type { StatsResponse } from "@shared/schemas/stats";
import { keepPreviousData, queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";

export const statsQueryKey = (year: number) => ["stats", year] as const;

function statsOptions(year: number) {
  return queryOptions({
    queryKey: statsQueryKey(year),
    queryFn: () => api.get<StatsResponse>(`/api/stats/${year}`),
  });
}

/** Yearly statistics; the previous year's data stays on screen while the next one loads. */
export function useStats(year: number) {
  return useQuery({
    ...statsOptions(year),
    placeholderData: keepPreviousData,
  });
}

export function useStatsYears(years: number[]) {
  return useQueries({ queries: years.map(statsOptions) });
}
