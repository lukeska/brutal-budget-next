import { compareExpenseCategories, trendTotals, trendWindow } from "@client/features/stats/trends";
import type { StatsCategory, StatsResponse } from "@shared/schemas/stats";
import { describe, expect, it } from "vitest";

function category(id: string, type: StatsCategory["type"], january: number): StatsCategory {
  const months = [january, ...Array<number>(10).fill(0), 9999];
  return { categoryId: id, name: id, type, colour: "", icon: "", months, totalMinor: january + 9999 };
}

function stats(year: number, byCategory: StatsCategory[] = []): StatsResponse {
  return {
    year,
    baseCurrency: "EUR",
    months: Array.from({ length: 12 }, (_, index) => {
      const incomeMinor = index === 11 ? 0 : 1000;
      const expenseMinor = index === 11 ? 20000 : 400;
      return {
        month: `${year}-${index + 1}`,
        incomeMinor,
        expenseMinor,
        netMinor: incomeMinor - expenseMinor,
      };
    }),
    byCategory,
    waitingCount: 0,
    latestRates: { date: null, rates: {} },
  };
}

describe("statistics trends", () => {
  it("uses the same completed months only when the current year is in the window", () => {
    expect(trendWindow("2026-03-15", false)).toEqual({
      years: [2022, 2023, 2024, 2025, 2026],
      end: 2026,
      latestEnd: 2026,
      months: 2,
    });
    expect(trendWindow("2026-03-15", false, 2025)).toMatchObject({ end: 2025, months: 12 });
    expect(trendWindow("2026-03-15", true, 2026)).toMatchObject({ end: 2025, months: 12 });
    expect(trendWindow("2026-01-31", false)).toMatchObject({ end: 2025, months: 12 });
  });

  it("adds only the selected months and preserves a negative net", () => {
    expect(trendTotals(stats(2025), 2)).toEqual({
      year: 2025,
      incomeMinor: 2000,
      expenseMinor: 800,
      netMinor: 1200,
    });
    expect(trendTotals(stats(2025), 12).netMinor).toBe(-13400);
  });

  it("compares expense categories including new and discontinued spending", () => {
    const earlier = stats(2025, [category("Food", "expense", 120), category("Books", "expense", 100)]);
    const later = stats(2026, [
      category("Food", "expense", 150),
      category("Travel", "expense", 200),
      category("Salary", "income", 9000),
      category("December only", "expense", 0),
    ]);
    expect(compareExpenseCategories(earlier, later, 1)).toMatchObject([
      { id: "Travel", earlierMinor: 0, laterMinor: 200, changeMinor: 200, changeRatio: null },
      { id: "Books", earlierMinor: 100, laterMinor: 0, changeMinor: -100, changeRatio: -1 },
      { id: "Food", earlierMinor: 120, laterMinor: 150, changeMinor: 30, changeRatio: 0.25 },
    ]);
  });
});
