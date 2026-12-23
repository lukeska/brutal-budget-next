import type { StatsResponse } from "@shared/schemas/stats";

const WINDOW_LENGTH = 5;
export const EARLIEST_WINDOW_END = 1000 + WINDOW_LENGTH - 1;

export function trendWindow(today: string, fullYears: boolean, requestedEnd?: number) {
  const currentYear = Number(today.slice(0, 4));
  const completedMonths = Number(today.slice(5, 7)) - 1;
  const latestEnd = fullYears || completedMonths === 0 ? currentYear - 1 : currentYear;
  const end = Math.max(EARLIEST_WINDOW_END, Math.min(requestedEnd ?? latestEnd, latestEnd));
  const years = Array.from({ length: WINDOW_LENGTH }, (_, index) => end - WINDOW_LENGTH + 1 + index);
  return { years, end, latestEnd, months: end === currentYear ? completedMonths : 12 };
}

export function trendTotals({ year, months }: StatsResponse, monthCount: number) {
  let incomeMinor = 0;
  let expenseMinor = 0;
  let netMinor = 0;
  for (const month of months.slice(0, monthCount)) {
    incomeMinor += month.incomeMinor;
    expenseMinor += month.expenseMinor;
    netMinor += month.netMinor;
  }
  return { year, incomeMinor, expenseMinor, netMinor };
}

export function compareExpenseCategories(earlier: StatsResponse, later: StatsResponse, monthCount: number) {
  const categories = new Map<
    string,
    { id: string; name: string; earlierMinor: number; laterMinor: number }
  >();
  const addCategories = (stats: StatsResponse, field: "earlierMinor" | "laterMinor") => {
    for (const category of stats.byCategory) {
      if (category.type !== "expense") continue;
      const { categoryId: id, name, months } = category;
      const entry = categories.get(id) ?? { id, name, earlierMinor: 0, laterMinor: 0 };
      entry.name = name;
      entry[field] = months.slice(0, monthCount).reduce((total, amount) => total + amount, 0);
      categories.set(id, entry);
    }
  };
  addCategories(earlier, "earlierMinor");
  addCategories(later, "laterMinor");
  return [...categories.values()]
    .filter(({ earlierMinor, laterMinor }) => earlierMinor !== 0 || laterMinor !== 0)
    .map((category) => {
      const { earlierMinor, laterMinor } = category;
      const changeMinor = laterMinor - earlierMinor;
      return {
        ...category,
        changeMinor,
        changeRatio: earlierMinor === 0 ? null : changeMinor / Math.abs(earlierMinor),
      };
    })
    .sort((a, b) => Math.abs(b.changeMinor) - Math.abs(a.changeMinor) || a.name.localeCompare(b.name));
}
