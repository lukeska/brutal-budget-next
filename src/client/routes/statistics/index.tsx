import { type CurrencyCode, exponentOf, formatWholeMinor } from "@shared/money";
import type { StatsCategory, StatsResponse } from "@shared/schemas/stats";
import { IconChevronLeft, IconChevronRight, IconClockHour4, IconTable } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  type TooltipContentProps,
  type TooltipValueType,
  XAxis,
  YAxis,
} from "recharts";
import { EmptyState } from "@/components/EmptyState";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Page } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMe } from "../../features/auth/use-me";
import { type DisplayCurrency, useDisplayCurrency, useHeaderCurrency } from "../../features/display-currency";
import { PayrollSummary } from "../../features/payslips/PayrollSummary";
import { useStats } from "../../features/stats/api";
import { StatisticsTrends } from "../../features/stats/StatisticsTrends";

export const Route = createFileRoute("/statistics/")({
  validateSearch: (search: Record<string, unknown>): { view?: "payroll" | "trends"; year?: number } => ({
    view: search.view === "payroll" || search.view === "trends" ? search.view : undefined,
    year:
      typeof search.year === "number" &&
      Number.isInteger(search.year) &&
      search.year >= 1000 &&
      search.year <= 9999
        ? search.year
        : undefined,
  }),
  component: StatisticsPage,
});

type CategoryType = StatsCategory["type"];
type Period = "year" | `${number}`;

const MONTH_LABELS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat(undefined, { month: "short" }).format(new Date(2000, i, 1)),
);
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2000, i, 1)),
);

/** Short axis label such as "€1.2K"; display only, so a float is fine here. */
const compactFormatters = new Map<CurrencyCode, Intl.NumberFormat>();

function compact(minor: number, currency: CurrencyCode): string {
  let formatter = compactFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    });
    compactFormatters.set(currency, formatter);
  }
  return formatter.format(minor / 10 ** exponentOf(currency));
}

function StatisticsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const year = search.year ?? new Date().getFullYear();
  const payroll = search.view === "payroll";
  const trends = search.view === "trends";
  const ownerId = useMe().data?.id;
  const setYear = (next: number) => void navigate({ search: { ...search, year: next }, replace: true });

  const stepper = (
    <div className="flex items-center gap-1 self-start rounded-4xl bg-muted p-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous year"
        disabled={year <= 1000}
        onClick={() => setYear(year - 1)}
      >
        <IconChevronLeft aria-hidden size={20} />
      </Button>
      <span className="min-w-16 text-center font-numbers text-lg font-semibold" aria-live="polite">
        {year}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next year"
        disabled={year >= 9999}
        onClick={() => setYear(year + 1)}
      >
        <IconChevronRight aria-hidden size={20} />
      </Button>
    </div>
  );
  return (
    <Page title="Statistics" stepper={trends ? undefined : stepper}>
      <nav aria-label="Statistics view" className="mb-4 flex flex-wrap gap-2">
        <Link
          to="/statistics"
          search={{ year: trends ? undefined : search.year }}
          aria-current={!search.view ? "page" : undefined}
          className={buttonVariants({ variant: search.view ? "outline" : "secondary" })}
        >
          Budget
        </Link>
        <Link
          to="/statistics"
          search={{ view: "payroll", year: trends ? undefined : search.year }}
          aria-current={payroll ? "page" : undefined}
          className={buttonVariants({ variant: payroll ? "secondary" : "outline" })}
        >
          Payroll
        </Link>
        <Link
          to="/statistics"
          search={{ view: "trends", year: trends ? search.year : undefined }}
          aria-current={trends ? "page" : undefined}
          className={buttonVariants({ variant: trends ? "secondary" : "outline" })}
        >
          Trends
        </Link>
      </nav>
      {trends ? (
        <StatisticsTrends endYear={search.year} onEndYearChange={setYear} />
      ) : payroll ? (
        ownerId && <PayrollSummary key={ownerId} ownerId={ownerId} year={year} />
      ) : (
        <BudgetStatistics year={year} />
      )}
    </Page>
  );
}

function BudgetStatistics({ year }: { year: number }) {
  const { data, isPending, isError } = useStats(year);
  const statsDisplay = useDisplayCurrency(data);
  const display = useHeaderCurrency() ?? statsDisplay;
  return isPending ? (
    <div className="flex flex-col gap-6">
      <span className="sr-only">Loading…</span>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
      </div>
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  ) : isError || !data ? (
    <EmptyState title="Statistics couldn't load">Check your connection and try again.</EmptyState>
  ) : (
    <YearStats data={data} display={display} />
  );
}

function YearStats({ data, display }: { data: StatsResponse; display: DisplayCurrency }) {
  const { currency, convert } = display;
  const totals = useMemo(
    () =>
      data.months.reduce(
        (t, m) => ({ income: t.income + m.incomeMinor, expense: t.expense + m.expenseMinor }),
        { income: 0, expense: 0 },
      ),
    [data],
  );
  const hasEntries = data.byCategory.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Total label="Income" minor={convert(totals.income)} currency={currency} accent="var(--chart-3)" />
        <Total label="Expenses" minor={convert(totals.expense)} currency={currency} accent="var(--chart-2)" />
        <Total
          label="Net"
          minor={convert(totals.income - totals.expense)}
          currency={currency}
          accent="var(--chart-1)"
          signed
        />
      </dl>

      {data.waitingCount > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">
          <IconClockHour4 aria-hidden size={18} className="mt-px shrink-0 text-primary" />
          <span>
            {data.waitingCount} {data.waitingCount === 1 ? "entry is" : "entries are"} waiting for a rate and
            not counted yet.
          </span>
        </p>
      )}

      {currency !== data.baseCurrency && display.rateDate && (
        <p className="text-sm text-muted-foreground">
          Shown in {currency} at the rate of {display.rateDate}. Totals are kept in {data.baseCurrency}.
        </p>
      )}

      {hasEntries ? (
        <>
          <MonthlyBars data={data} display={display} />
          <CategoryShare data={data} display={display} />
          <NetLine data={data} display={display} />
          <DataTable data={data} display={display} />
        </>
      ) : (
        <EmptyState title={`No income or expenses in ${data.year}`} />
      )}
    </div>
  );
}

function Total({
  label,
  minor,
  currency,
  accent,
  signed,
}: {
  label: string;
  minor: number;
  currency: CurrencyCode;
  accent: string;
  signed?: boolean;
}) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-1">
        <dt className="flex items-center gap-2 text-sm text-muted-foreground">
          <span aria-hidden className="size-2.5 rounded-full" style={{ background: accent }} />
          {label}
        </dt>
        <dd className="text-2xl font-semibold tracking-tight md:text-3xl">
          <Money whole minor={minor} currency={currency} signed={signed} />
        </dd>
      </CardContent>
    </Card>
  );
}

function Section({
  title,
  description,
  children,
  aside,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:grid">
        <CardTitle>
          <h2 className="text-lg font-semibold">{title}</h2>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {aside && <CardAction>{aside}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Tooltip rows as formatted money; months where a series is zero are left out. */
function MoneyTooltip({
  active,
  label,
  payload,
  currency,
}: Partial<TooltipContentProps<TooltipValueType, string | number>> & { currency: CurrencyCode }) {
  return (
    <ChartTooltipContent
      active={active}
      label={label}
      payload={payload?.filter((p) => typeof p.value === "number" && p.value !== 0)}
      formatter={(value, name, item) => (
        <>
          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: item.color }} />
          <span className="flex flex-1 items-center justify-between gap-4 leading-none">
            <span className="text-muted-foreground">{name}</span>
            <span className="font-numbers font-medium text-foreground">
              {formatWholeMinor(value as number, currency)}
            </span>
          </span>
        </>
      )}
    />
  );
}

function MonthlyBars({ data, display }: { data: StatsResponse; display: DisplayCurrency }) {
  const [type, setType] = useState<CategoryType>("expense");
  const categories = data.byCategory.filter((c) => c.type === type);
  const rows = MONTH_LABELS.map((label, i) => {
    const row: Record<string, number | string> = { label };
    for (const c of categories) row[c.categoryId] = display.convert(c.months[i] ?? 0);
    return row;
  });
  const config: ChartConfig = Object.fromEntries(categories.map((c) => [c.categoryId, { label: c.name }]));
  const total = categories.reduce((s, c) => s + c.totalMinor, 0);

  return (
    <Section
      title="By month"
      description={
        <>
          {type === "expense" ? "Expenses" : "Income"} in {data.year}:{" "}
          <Money
            whole
            minor={display.convert(total)}
            currency={display.currency}
            className="text-foreground"
          />
        </>
      }
      aside={<TypeSwitch value={type} onChange={setType} />}
    >
      <ChartContainer id="monthly" config={config} className="aspect-auto h-80 w-full" aria-hidden>
        <BarChart data={rows} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            width={64}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => compact(v, display.currency)}
          />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", radius: 8 }}
            content={(props) => <MoneyTooltip {...props} currency={display.currency} />}
          />
          <ChartLegend content={<ChartLegendContent className="flex-wrap gap-x-4 gap-y-1.5" />} />
          {categories.map((c, i) => (
            <Bar
              key={c.categoryId}
              dataKey={c.categoryId}
              name={c.name}
              stackId="month"
              fill={c.colour}
              radius={i === categories.length - 1 ? [6, 6, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ChartContainer>
    </Section>
  );
}

function TypeSwitch({ value, onChange }: { value: CategoryType; onChange: (v: CategoryType) => void }) {
  return (
    <Segmented
      aria-label="Entry type"
      value={value}
      onChange={onChange}
      className="w-auto"
      options={[
        { value: "expense", label: "Expenses" },
        { value: "income", label: "Income" },
      ]}
    />
  );
}

function CategoryShare({ data, display }: { data: StatsResponse; display: DisplayCurrency }) {
  const [type, setType] = useState<CategoryType>("expense");
  const [period, setPeriod] = useState<Period>("year");
  const monthIndex = period === "year" ? null : Number(period);
  const rows = data.byCategory
    .filter((c) => c.type === type)
    .map((c) => ({ ...c, amount: monthIndex === null ? c.totalMinor : (c.months[monthIndex] ?? 0) }))
    .filter((c) => c.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  const periodName = monthIndex === null ? String(data.year) : `${MONTH_NAMES[monthIndex]} ${data.year}`;

  return (
    <Section
      title="Share by category"
      description={
        rows.length > 0 ? (
          <>
            {periodName}:{" "}
            <Money
              whole
              minor={display.convert(sum)}
              currency={display.currency}
              className="text-foreground"
            />
          </>
        ) : null
      }
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="share-period">
            Period
          </label>
          <NativeSelect
            id="share-period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            className="w-40"
          >
            <option value="year">Whole year</option>
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={String(i)}>
                {name}
              </option>
            ))}
          </NativeSelect>
          <TypeSwitch value={type} onChange={setType} />
        </div>
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in {periodName}.</p>
      ) : (
        <ul className="flex flex-col gap-4" aria-label={`Share by category, ${periodName}`}>
          {rows.map((r) => {
            const pct = sum > 0 ? (r.amount / sum) * 100 : 0;
            return (
              <li key={r.categoryId} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: r.colour }}
                    />
                    <span className="truncate">{r.name}</span>
                  </span>
                  <span className="flex gap-3">
                    <Money whole minor={display.convert(r.amount)} currency={display.currency} />
                    <span className="w-12 text-right font-numbers text-muted-foreground">
                      {pct.toFixed(1)}%
                    </span>
                  </span>
                </div>
                <div
                  className="h-2.5 overflow-hidden rounded-full"
                  style={{ background: `color-mix(in oklch, ${r.colour} 15%, transparent)` }}
                  aria-hidden
                >
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(pct, 0)}%`, background: r.colour }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

const NET_CONFIG = { net: { label: "Net", color: "var(--chart-1)" } } satisfies ChartConfig;

function NetLine({ data, display }: { data: StatsResponse; display: DisplayCurrency }) {
  const rows = data.months.map((m, i) => ({ label: MONTH_LABELS[i], net: display.convert(m.netMinor) }));
  const net = data.months.reduce((s, m) => s + m.netMinor, 0);
  return (
    <Section
      title="Net by month"
      description={
        <>
          Net for {data.year}: <Money whole minor={display.convert(net)} currency={display.currency} signed />
        </>
      }
    >
      <ChartContainer id="net" config={NET_CONFIG} className="aspect-auto h-60 w-full" aria-hidden>
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            width={64}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => compact(v, display.currency)}
          />
          <ReferenceLine y={0} stroke="var(--border)" />
          <ChartTooltip
            cursor={{ stroke: "var(--border)" }}
            content={(props) => <MoneyTooltip {...props} currency={display.currency} />}
          />
          <Line
            type="monotone"
            dataKey="net"
            name="Net"
            stroke="var(--color-net)"
            strokeWidth={2.5}
            dot={{ r: 3.5, fill: "var(--color-net)", strokeWidth: 0 }}
            activeDot={{ r: 5, stroke: "var(--background)", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </Section>
  );
}

/** The same numbers as the charts, as a table for screen readers and anyone who prefers one. */
function DataTable({ data, display }: { data: StatsResponse; display: DisplayCurrency }) {
  const { convert, currency } = display;
  return (
    <Card size="sm">
      <details className="group/details">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-(--card-spacing) text-sm font-medium">
          <IconTable aria-hidden size={18} className="text-muted-foreground" />
          Show as table
        </summary>
        <CardContent className="mt-2 flex flex-col gap-8">
          <Table>
            <caption className="sr-only">
              Income, expenses and net by month in {data.year}, in {currency}
            </caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Month</TableHead>
                <TableHead scope="col" className="text-right">
                  Income
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Expenses
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Net
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.months.map((m, i) => (
                <TableRow key={m.month}>
                  <TableHead scope="row" className="font-normal text-foreground">
                    {MONTH_NAMES[i]}
                  </TableHead>
                  <TableCell className="text-right">
                    <Money whole minor={convert(m.incomeMinor)} currency={currency} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money whole minor={convert(m.expenseMinor)} currency={currency} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money whole minor={convert(m.netMinor)} currency={currency} signed />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <Table>
            <caption className="sr-only">
              Amounts by category and month in {data.year}, in {currency}
            </caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Category</TableHead>
                {MONTH_LABELS.map((label) => (
                  <TableHead key={label} scope="col" className="text-right">
                    {label}
                  </TableHead>
                ))}
                <TableHead scope="col" className="text-right">
                  Total
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.byCategory.map((c) => (
                <TableRow key={c.categoryId}>
                  <TableHead scope="row" className="font-normal text-foreground">
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ background: c.colour }}
                      />
                      {c.name}{" "}
                      <span className="text-muted-foreground">
                        ({c.type === "expense" ? "expense" : "income"})
                      </span>
                    </span>
                  </TableHead>
                  {c.months.map((v, i) => (
                    <TableCell key={MONTH_LABELS[i]} className="text-right">
                      <Money whole minor={convert(v)} currency={currency} />
                    </TableCell>
                  ))}
                  <TableCell className="text-right font-medium">
                    <Money whole minor={convert(c.totalMinor)} currency={currency} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </details>
    </Card>
  );
}
