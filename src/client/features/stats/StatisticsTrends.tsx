import { exponentOf, formatWholeMinor } from "@shared/money";
import type { StatsResponse } from "@shared/schemas/stats";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { todayIn } from "@/lib/date";
import { type DisplayCurrency, useDisplayCurrency, useHeaderCurrency } from "../display-currency";
import { useSettings } from "../settings/api";
import { useStatsYears } from "./api";
import { compareExpenseCategories, EARLIEST_WINDOW_END, trendTotals, trendWindow } from "./trends";

const METRICS = [
  { value: "incomeMinor", label: "Income" },
  { value: "expenseMinor", label: "Expenses" },
  { value: "netMinor", label: "Net" },
] as const;
type Metric = (typeof METRICS)[number]["value"];
const CHART_CONFIG = {
  incomeMinor: { label: "Income", color: "var(--chart-3)" },
  expenseMinor: { label: "Expenses", color: "var(--chart-2)" },
  netMinor: { label: "Net", color: "var(--chart-1)" },
} satisfies ChartConfig;
const PERIODS = [
  { value: "comparable", label: "Same months" },
  { value: "full", label: "Full years" },
] as const;
const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const mobileAmount = "whitespace-normal [overflow-wrap:anywhere]";

export function StatisticsTrends({
  endYear,
  onEndYearChange,
}: {
  endYear?: number;
  onEndYearChange: (year: number) => void;
}) {
  const [period, setPeriod] = useState<"comparable" | "full">("comparable");
  const [metric, setMetric] = useState<Metric>("expenseMinor");
  const settings = useSettings();
  const today = todayIn(settings.data?.household.timezone);
  const { years, end, latestEnd, months } = trendWindow(today, period === "full", endYear);
  const queries = useStatsYears(years);
  const stats = queries.flatMap(({ data }) => (data ? [data] : []));
  const fallbackDisplay = useDisplayCurrency(stats[0]);
  const display = useHeaderCurrency() ?? fallbackDisplay;
  const failed = queries.some((query) => query.isError);
  const firstYear = years[0];
  const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });
  const january = monthName.format(new Date(2000, 0, 1));
  const periodLabel =
    months === 12
      ? "Complete calendar years"
      : months === 1
        ? `${january} in each year`
        : `${january}–${monthName.format(new Date(2000, months - 1, 1))} in each year`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-4xl bg-muted p-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous five-year window"
            disabled={end <= EARLIEST_WINDOW_END}
            onClick={() => onEndYearChange(end - 1)}
          >
            <IconChevronLeft aria-hidden size={20} />
          </Button>
          <span className="min-w-24 text-center font-numbers font-semibold" aria-live="polite">
            {firstYear}–{end}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next five-year window"
            disabled={end >= latestEnd}
            onClick={() => onEndYearChange(end + 1)}
          >
            <IconChevronRight aria-hidden size={20} />
          </Button>
        </div>
        <Segmented
          options={PERIODS}
          value={period}
          onChange={setPeriod}
          aria-label="Comparison period"
          className="sm:w-auto"
        />
      </div>
      {failed ? (
        <div role="alert" className="flex items-center gap-3">
          <p>Couldn’t load statistics for every year.</p>
          <Button
            variant="outline"
            onClick={() =>
              void Promise.all(queries.filter((query) => query.isError).map((query) => query.refetch()))
            }
          >
            Retry
          </Button>
        </div>
      ) : stats.length < years.length ? (
        <div role="status">
          <span className="sr-only">Loading trends…</span>
          <Skeleton className="h-80 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <AnnualTrends
            stats={stats}
            months={months}
            periodLabel={periodLabel}
            display={display}
            metric={metric}
            setMetric={setMetric}
          />
          <CategoryComparison key={end} stats={stats} months={months} display={display} />
        </>
      )}
    </div>
  );
}

type TrendProps = { stats: StatsResponse[]; months: number; display: DisplayCurrency };

function AnnualTrends({
  stats,
  months,
  periodLabel,
  display,
  metric,
  setMetric,
}: TrendProps & { periodLabel: string; metric: Metric; setMetric: (metric: Metric) => void }) {
  const { currency, convert } = display;
  const totals = stats.map((year) => trendTotals(year, months));
  const chartData = totals.map((row) => ({ year: row.year, [metric]: convert(row[metric]) }));
  const compact = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Annual trends</CardTitle>
        <CardDescription>{periodLabel}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4">
        <Segmented
          options={METRICS}
          value={metric}
          onChange={setMetric}
          aria-label="Chart metric"
          className="sm:w-auto"
        />
        <ChartContainer
          id="annual-trends"
          config={CHART_CONFIG}
          className="aspect-auto h-56 w-full sm:h-72"
          aria-hidden
        >
          <BarChart data={chartData} accessibilityLayer={false}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="year" tickLine={false} axisLine={false} />
            <YAxis
              width={64}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => compact.format(value / 10 ** exponentOf(currency))}
            />
            <ReferenceLine y={0} stroke="var(--border)" />
            <ChartTooltip
              content={
                <ChartTooltipContent formatter={(value) => formatWholeMinor(Number(value), currency)} />
              }
            />
            <Bar
              dataKey={metric}
              fill={`var(--color-${metric})`}
              radius={4}
              maxBarSize={56}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
        <ul aria-label="Annual totals" className="divide-y border-y">
          {totals.map((row) => (
            <li key={row.year}>
              <Link
                to="/statistics"
                search={{ year: row.year }}
                className="grid grid-cols-3 gap-x-2 gap-y-1 rounded-lg px-2 py-3 hover:bg-muted/60 sm:grid-cols-4 sm:items-center"
              >
                <span className="col-span-3 flex items-center gap-1 font-semibold sm:col-span-1">
                  {row.year}
                  <span className="sr-only"> monthly budget</span>
                  <IconChevronRight size={16} aria-hidden />
                </span>
                {METRICS.map(({ value, label }) => (
                  <span key={value} className="min-w-0 text-sm sm:text-right">
                    <span className="block text-xs text-muted-foreground">{label}</span>
                    <Money minor={convert(row[value])} currency={currency} whole className={mobileAmount} />
                  </span>
                ))}
              </Link>
            </li>
          ))}
        </ul>
        {stats.some((year) => year.waitingCount > 0) && (
          <p className="text-sm text-muted-foreground">
            Entries waiting for exchange rates are omitted from totals.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function CategoryComparison({ stats, months, display }: TrendProps) {
  const [earlier, setEarlier] = useState(stats.length - 2);
  const [later, setLater] = useState(stats.length - 1);
  const earlierStats = stats[earlier];
  const laterStats = stats[later];
  if (!earlierStats || !laterStats) return null;
  const rows = compareExpenseCategories(earlierStats, laterStats, months);
  const { currency, convert } = display;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Expense comparison</CardTitle>
        <CardDescription>Compare spending by category across two years.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4">
        <div className="grid max-w-sm grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <label htmlFor="trends-earlier-year">Earlier year</label>
            <NativeSelect
              id="trends-earlier-year"
              value={earlier}
              onChange={(event) => setEarlier(Number(event.target.value))}
            >
              {stats.slice(0, later).map(({ year }, index) => (
                <option key={year} value={index}>
                  {year}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <label htmlFor="trends-later-year">Later year</label>
            <NativeSelect
              id="trends-later-year"
              value={later}
              onChange={(event) => setLater(Number(event.target.value))}
            >
              {stats.slice(earlier + 1).map(({ year }, index) => (
                <option key={year} value={earlier + 1 + index}>
                  {year}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No categorized expenses in these comparison periods.
          </p>
        ) : (
          <ul aria-label="Expense category changes" className="divide-y border-y">
            {rows.map((row) => (
              <li
                key={row.id}
                className="grid grid-cols-3 gap-x-2 gap-y-1 py-3 text-sm sm:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))]"
              >
                <span className="col-span-3 min-w-0 font-semibold [overflow-wrap:anywhere] sm:col-span-1">
                  {row.name}
                </span>
                <span className="min-w-0 sm:text-right">
                  <span className="block text-xs text-muted-foreground">{earlierStats.year}</span>
                  <Money
                    minor={convert(row.earlierMinor)}
                    currency={currency}
                    whole
                    className={mobileAmount}
                  />
                </span>
                <span className="min-w-0 sm:text-right">
                  <span className="block text-xs text-muted-foreground">{laterStats.year}</span>
                  <Money minor={convert(row.laterMinor)} currency={currency} whole className={mobileAmount} />
                </span>
                <span className="min-w-0 sm:text-right">
                  <span className="block text-xs text-muted-foreground">Change</span>
                  {row.changeMinor > 0 && "+"}
                  <Money
                    minor={convert(row.changeMinor)}
                    currency={currency}
                    whole
                    className={mobileAmount}
                  />
                  <span className="block text-xs text-muted-foreground">
                    {row.changeRatio === null ? "New" : percent.format(row.changeRatio)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
