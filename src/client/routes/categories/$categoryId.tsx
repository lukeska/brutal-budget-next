import type { CategorySummary } from "@shared/schemas/category";
import type { Entry } from "@shared/schemas/entry";
import { IconArrowLeft, IconClockHour4 } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CategoryIcon } from "../../components/CategoryIcon";
import { DisplayMoney } from "../../components/ui/money";
import { Page } from "../../components/ui/page";
import { openEdit } from "../../drawer/store";
import { useCategorySummary } from "../../features/categories/api";
import { cn } from "../../lib/cn";
import { formatIsoDate } from "../../lib/date";

export const Route = createFileRoute("/categories/$categoryId")({
  component: CategoryDetail,
});

function monthLabel(month: string, style: "short" | "long" = "short"): string {
  return formatIsoDate(`${month}-01`, { month: style, year: style === "long" ? "numeric" : "2-digit" });
}

const backLink = (
  <Button variant="ghost" size="sm" asChild>
    <Link to="/categories">
      <IconArrowLeft aria-hidden />
      All categories
    </Link>
  </Button>
);

function CategoryDetail() {
  const { categoryId } = Route.useParams();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const { data, isPending, isError } = useCategorySummary(categoryId, month);

  if (isPending)
    return (
      <Page title="Category" actions={backLink}>
        <div className="flex flex-col gap-6" aria-busy="true">
          <span className="sr-only">Loading…</span>
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      </Page>
    );
  if (isError || !data)
    return (
      <Page title="Category" actions={backLink}>
        <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Couldn't load this category.
        </p>
      </Page>
    );

  const { category, baseCurrency } = data;
  const selected = data.month;
  const selectedTotal = data.months.find((m) => m.month === selected)?.totalMinor;

  return (
    <Page
      title={
        <span className="flex items-center gap-3">
          <CategoryIcon icon={category.icon} colour={category.colour} size="lg" />
          <span className="flex flex-wrap items-center gap-2">
            {category.name}
            {category.archived && (
              <Badge variant="secondary" className="font-sans">
                archived
              </Badge>
            )}
          </span>
        </span>
      }
      actions={backLink}
    >
      <div className="grid items-start gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Last 12 months</CardTitle>
          </CardHeader>
          <CardContent className="px-3">
            <MonthBars summary={data} selected={selected} onSelect={setMonth} />
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <header
            className="flex items-center justify-between gap-3 border-b px-5 py-4"
            style={{ backgroundColor: `color-mix(in oklch, ${category.colour} 10%, transparent)` }}
          >
            <h2 className="font-heading text-lg font-semibold">{monthLabel(selected, "long")}</h2>
            {selectedTotal !== undefined && (
              <DisplayMoney
                whole
                minor={selectedTotal}
                currency={baseCurrency}
                className="text-2xl font-semibold tracking-tight"
              />
            )}
          </header>
          {category.children.length > 0 && <Breakdown summary={data} />}
          <EntryList entries={data.entries} summary={data} />
        </Card>
      </div>
    </Page>
  );
}

/** Twelve months as horizontal bars; the selected month's bar takes the category colour. */
function MonthBars({
  summary,
  selected,
  onSelect,
}: {
  summary: CategorySummary;
  selected: string;
  onSelect: (month: string) => void;
}) {
  const max = Math.max(1, ...summary.months.map((m) => m.totalMinor));
  const colour = summary.category.colour;
  return (
    <ol className="flex flex-col gap-0.5" aria-label="Monthly totals">
      {[...summary.months].reverse().map((m) => {
        const active = m.month === selected;
        return (
          <li key={m.month}>
            <button
              type="button"
              onClick={() => onSelect(m.month)}
              aria-pressed={active}
              className={cn(
                "grid w-full grid-cols-[4rem_1fr_6.5rem] items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors",
                "hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                active && "bg-muted",
              )}
            >
              <span
                className={cn("text-sm", active ? "font-semibold text-foreground" : "text-muted-foreground")}
              >
                {monthLabel(m.month)}
              </span>
              <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full transition-[width] duration-500"
                  style={{
                    width: `${(m.totalMinor / max) * 100}%`,
                    backgroundColor: active ? colour : `color-mix(in oklch, ${colour} 40%, transparent)`,
                  }}
                />
              </span>
              <DisplayMoney
                whole
                minor={m.totalMinor}
                currency={summary.baseCurrency}
                className={cn("text-right text-sm", active ? "font-semibold" : "text-muted-foreground")}
              />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The month split between the category itself and each subcategory. */
function Breakdown({ summary }: { summary: CategorySummary }) {
  const { category } = summary;
  const totals = new Map(summary.breakdown.map((b) => [b.categoryId, b.totalMinor]));
  const rows = [
    ...category.children.map((c) => ({ id: c.id, name: c.name, icon: c.icon })),
    { id: category.id, name: `${category.name} itself`, icon: category.icon },
  ].filter((r) => totals.has(r.id));
  if (rows.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 border-b px-5 py-3">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 py-1 text-sm">
          <CategoryIcon icon={r.icon} colour={category.colour} size="sm" />
          <span className="flex-1 truncate">{r.name}</span>
          <DisplayMoney
            whole
            minor={totals.get(r.id) ?? 0}
            currency={summary.baseCurrency}
            className="font-medium"
          />
        </li>
      ))}
    </ul>
  );
}

function EntryList({ entries, summary }: { entries: Entry[]; summary: CategorySummary }) {
  if (entries.length === 0)
    return <EmptyState title="No entries this month." className="rounded-none border-0 bg-transparent" />;
  const names = new Map([summary.category, ...summary.category.children].map((c) => [c.id, c.name] as const));
  return (
    <ul className="divide-y">
      {entries.map((e) => (
        <li key={e.id}>
          <button
            type="button"
            onClick={() => openEdit(e.id, e.kind === "income" ? "income" : "expense")}
            className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
          >
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted font-numbers text-sm font-medium text-muted-foreground">
              {e.date.slice(8)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{e.notes || names.get(e.categoryId ?? "") || "—"}</span>
              {e.categoryId !== summary.category.id && e.notes && (
                <span className="truncate text-sm text-muted-foreground">
                  {names.get(e.categoryId ?? "")}
                </span>
              )}
            </span>
            {e.fxState === "waiting" && (
              <Badge variant="outline" className="text-muted-foreground">
                <IconClockHour4 aria-hidden />
                waiting for rate
              </Badge>
            )}
            <DisplayMoney
              minor={e.amountMinor}
              currency={e.currency}
              baseMinor={e.baseAmountMinor}
              className="font-medium"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
