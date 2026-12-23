import { type CurrencyCode, formatWholeMinor } from "@shared/money";
import type { MonthCategory, MonthEntry, MonthResponse } from "@shared/schemas/month";
import {
  type Icon,
  IconArrowDownRight,
  IconArrowUpRight,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconClockHour4,
  IconScale,
} from "@tabler/icons-react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  type CSSProperties,
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmptyState } from "@/components/EmptyState";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CategoryIcon, iconComponent } from "../components/CategoryIcon";
import { EntryRow } from "../components/EntryRow";
import { Button } from "../components/ui/button";
import { Money } from "../components/ui/money";
import { Page } from "../components/ui/page";
import { openCreate } from "../drawer/store";
import { activeCategories, useCategories } from "../features/categories/api";
import { type DisplayCurrency, useDisplayCurrency, useHeaderCurrency } from "../features/display-currency";
import { useDeleteEntry } from "../features/entries/api";
import { currentMonth, shiftMonth, useMonth, useMonthSummaries } from "../features/month/api";
import { cn } from "../lib/cn";
import { formatIsoDate } from "../lib/date";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const Route = createFileRoute("/")({
  component: MonthPage,
  validateSearch: (search: Record<string, unknown>): { month?: string } => {
    const m = search.month;
    if (typeof m === "string" && MONTH_RE.test(m)) return { month: m };
    return {};
  },
});

const STRIPE_RADIUS = 12;

/** Used when a category has no colour of its own. */
const FALLBACK_COLOUR = "var(--muted-foreground)";

function shortMonthLabel(month: string): string {
  return formatIsoDate(`${month}-01`, { month: "short", year: "numeric" });
}

function dayLabel(date: string): string {
  return formatIsoDate(date, { weekday: "short", day: "numeric", month: "short" });
}

/** Signed contribution to the household net, in the base currency; zero for anything not counted. */
function netContribution(entry: MonthEntry): number {
  if (entry.baseAmountMinor === null) return 0;
  if (entry.kind === "income") return entry.baseAmountMinor;
  if (entry.kind === "expense") return -entry.baseAmountMinor;
  return 0;
}

function groupByDay(entries: MonthEntry[]): { date: string; netMinor: number; entries: MonthEntry[] }[] {
  const days: { date: string; netMinor: number; entries: MonthEntry[] }[] = [];
  for (const entry of entries) {
    let day = days.at(-1);
    if (day?.date !== entry.date) {
      day = { date: entry.date, netMinor: 0, entries: [] };
      days.push(day);
    }
    day.entries.push(entry);
    day.netMinor += netContribution(entry);
  }
  return days;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function MonthPicker({
  selected,
  onSelect,
  onClose,
}: {
  selected: string;
  onSelect: (month: string) => void;
  onClose: () => void;
}) {
  const [year, setYear] = useState(() => Number(selected.split("-")[0]));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="absolute top-full left-1/2 z-20 mt-2 w-72 -translate-x-1/2 rounded-2xl bg-popover p-3 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
    >
      <div className="mb-2 flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous year"
          onClick={() => setYear((y) => y - 1)}
        >
          <IconChevronLeft aria-hidden />
        </Button>
        <span className="font-heading text-sm font-semibold">{year}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Next year" onClick={() => setYear((y) => y + 1)}>
          <IconChevronRight aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {MONTH_NAMES.map((name, i) => {
          const m = `${year}-${String(i + 1).padStart(2, "0")}`;
          const active = m === selected;
          return (
            <button
              key={m}
              type="button"
              onClick={() => {
                onSelect(m);
                onClose();
              }}
              className={cn(
                "h-10 rounded-xl px-2 text-sm transition-colors md:h-9",
                active ? "bg-primary font-medium text-primary-foreground shadow-sm" : "hover:bg-muted",
              )}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MonthStripe({
  selected,
  onSelect,
  kindFilter,
  display,
}: {
  selected: string;
  onSelect: (month: string) => void;
  kindFilter: KindFilter;
  display: DisplayCurrency;
}) {
  // The center of the stripe only changes when the selected month falls outside its range.
  const [center, setCenter] = useState(selected);
  const firstMonth = shiftMonth(center, -STRIPE_RADIUS);
  const lastMonth = shiftMonth(center, STRIPE_RADIUS);
  if (selected < firstMonth || selected > lastMonth) setCenter(selected);

  const from = shiftMonth(center, -STRIPE_RADIUS);
  const to = shiftMonth(center, STRIPE_RADIUS);
  const { data } = useMonthSummaries(from, to);
  const [pickerOpen, setPickerOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolledCenter = useRef<string | null>(null);

  const months = useMemo(() => {
    const list: string[] = [];
    for (let i = -STRIPE_RADIUS; i <= STRIPE_RADIUS; i++) list.push(shiftMonth(center, i));
    return list;
  }, [center]);

  const amountMap = useMemo(() => {
    const map = new Map<string, number>();
    if (data)
      for (const m of data.months)
        map.set(m.month, kindFilter === "expense" ? m.expenseMinor : m.incomeMinor);
    return map;
  }, [data, kindFilter]);

  // Center the selected card on first render and when the stripe recenters.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || scrolledCenter.current === center) return;
    const idx = months.indexOf(selected);
    const card = el.children[idx] as HTMLElement | undefined;
    if (!card) return;
    el.scrollLeft = card.offsetLeft - el.offsetWidth / 2 + card.offsetWidth / 2;
    scrolledCenter.current = center;
  }, [center, months, selected]);

  const scroll = useCallback((dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const card = el.firstElementChild as HTMLElement | null;
    if (!card) return;
    const style = getComputedStyle(el);
    const gap = Number.parseFloat(style.gap) || 0;
    el.scrollBy({ left: dir * (card.offsetWidth + gap), behavior: "smooth" });
  }, []);

  return (
    <div className="relative" role="tablist" aria-label="Month">
      {/* Left arrow — desktop only */}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Scroll left"
        onClick={() => scroll(-1)}
        className="absolute top-1/2 -left-3 z-10 hidden -translate-y-1/2 rounded-full text-muted-foreground md:inline-flex"
      >
        <IconChevronLeft aria-hidden />
      </Button>

      <div
        ref={scrollRef}
        className="flex gap-2 overflow-x-auto scroll-smooth p-1 scrollbar-none md:mx-6"
        style={{ scrollSnapType: "x mandatory" }}
      >
        {months.map((m) => {
          const active = m === selected;
          const amount = amountMap.get(m) ?? 0;
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (active) setPickerOpen((v) => !v);
                else onSelect(m);
              }}
              className={cn(
                "flex shrink-0 snap-start flex-col items-center gap-0.5 rounded-2xl px-4 py-2.5 text-center transition-all",
                active
                  ? "bg-primary text-primary-foreground shadow-md shadow-primary/25"
                  : "bg-card text-foreground ring-1 ring-foreground/10 hover:bg-accent hover:ring-primary/40",
              )}
              style={{ minWidth: "6.5rem" }}
            >
              <span className="text-sm font-semibold">{shortMonthLabel(m)}</span>
              <span
                className={cn(
                  "font-numbers text-xs",
                  active ? "text-primary-foreground/75" : "text-muted-foreground",
                )}
              >
                {data
                  ? display.showingSecondary
                    ? formatWholeMinor(display.convert(amount), display.currency)
                    : formatWholeMinor(amount, data.baseCurrency as CurrencyCode)
                  : " "}
              </span>
            </button>
          );
        })}
      </div>

      {/* Right arrow — desktop only */}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Scroll right"
        onClick={() => scroll(1)}
        className="absolute top-1/2 -right-3 z-10 hidden -translate-y-1/2 rounded-full text-muted-foreground md:inline-flex"
      >
        <IconChevronRight aria-hidden />
      </Button>

      {pickerOpen && (
        <MonthPicker selected={selected} onSelect={onSelect} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  );
}

type KindFilter = "expense" | "income";

export function MonthPage() {
  const { month: searchMonth } = Route.useSearch();
  const navigate = useNavigate();
  const month = searchMonth ?? currentMonth();
  const setMonth = useCallback(
    (m: string) => navigate({ to: "/", search: { month: m }, replace: true }),
    [navigate],
  );
  const [kindFilter, setKindFilter] = useState<KindFilter>("expense");
  const { data, isPending, isError } = useMonth(month);
  const monthDisplay = useDisplayCurrency(data);
  const display = useHeaderCurrency() ?? monthDisplay;
  const stepper = (
    <MonthStripe selected={month} onSelect={setMonth} kindFilter={kindFilter} display={display} />
  );

  return (
    <Page stepper={stepper}>
      {isPending ? (
        <MonthSkeleton />
      ) : isError || !data ? (
        <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Couldn't load this month.
        </p>
      ) : (
        <MonthBody data={data} display={display} kindFilter={kindFilter} onKindChange={setKindFilter} />
      )}
    </Page>
  );
}

function MonthSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="col-span-2 h-16 rounded-2xl md:col-span-1 md:h-28" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Skeleton className="aspect-square w-full rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    </div>
  );
}

/* ---- Donut chart (ported from expense-donut.html) ---- */
const DC = 200;
const R_IN = 122;
const R_OUT = 170;
const SLICE_GAP = 0.05;
const BREATH_S = 5;
const BREATH_K = 0.022;
const WAVE_PX = 4;
const RND = 10;

function polar(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const lg = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, r1, a0);
  const [x1, y1] = polar(cx, cy, r1, a1);
  const [x2, y2] = polar(cx, cy, r0, a1);
  const [x3, y3] = polar(cx, cy, r0, a0);
  return `M${x0} ${y0}A${r1} ${r1} 0 ${lg} 1 ${x1} ${y1}L${x2} ${y2}A${r0} ${r0} 0 ${lg} 0 ${x3} ${y3}Z`;
}

const iconMarkupCache = new Map<string, string>();
function getIconMarkup(name: string): string {
  let markup = iconMarkupCache.get(name);
  if (markup !== undefined) return markup;
  const Comp = iconComponent(name);
  const html = renderToStaticMarkup(createElement(Comp, { size: 24, stroke: 2.2 }));
  // Extract the inner content (paths) from the rendered <svg>...</svg>
  const match = html.match(/<svg[^>]*>(.*)<\/svg>/s);
  markup = match?.[1] ?? "";
  iconMarkupCache.set(name, markup);
  return markup;
}

const easeOut3 = (t: number) => 1 - (1 - t) ** 3;
const prefersReduced =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function DonutChart({
  categories,
  totalMinor,
  display,
  title,
}: {
  categories: MonthCategory[];
  totalMinor: number;
  display: DisplayCurrency;
  title: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLDivElement>(null);
  const displayRef = useRef(display);
  const rafRef = useRef(0);
  const pinnedRef = useRef<number | null>(null);
  const previousCategories = useRef<MonthCategory[] | null>(null);
  const stateRef = useRef({ shown: [] as number[], lift: [] as number[], t0: 0, last: 0 });

  const N = categories.length;
  const targets = useMemo(() => categories.map((c) => c.totalMinor), [categories]);

  useEffect(() => {
    displayRef.current = display;
  }, [display]);

  useEffect(() => {
    if (previousCategories.current !== categories) {
      pinnedRef.current = null;
      previousCategories.current = categories;
    }
    const svg = svgRef.current;
    if (!svg || N === 0) return;
    const ns = "http://www.w3.org/2000/svg";

    svg.innerHTML = "";

    // Defs
    const defs = document.createElementNS(ns, "defs");
    const flt = document.createElementNS(ns, "filter");
    flt.id = "dg";
    flt.setAttribute("x", "-30%");
    flt.setAttribute("y", "-30%");
    flt.setAttribute("width", "160%");
    flt.setAttribute("height", "160%");
    const blurEl = document.createElementNS(ns, "feGaussianBlur");
    blurEl.id = "dgb";
    blurEl.setAttribute("stdDeviation", "5");
    blurEl.setAttribute("result", "b");
    const mrg = document.createElementNS(ns, "feMerge");
    mrg.innerHTML = '<feMergeNode in="b"/><feMergeNode in="SourceGraphic"/>';
    flt.append(blurEl, mrg);
    defs.append(flt);
    svg.append(defs);

    const root = document.createElementNS(ns, "g");
    root.id = "dr";
    const segsG = document.createElementNS(ns, "g");
    segsG.setAttribute("filter", "url(#dg)");
    const icnsG = document.createElementNS(ns, "g");
    icnsG.setAttribute("pointer-events", "none");
    root.append(segsG, icnsG);
    svg.append(root);

    const paths: SVGPathElement[] = [];
    const iconGs: SVGGElement[] = [];

    for (let i = 0; i < N; i++) {
      // Set through `style` so a theme variable works as the fallback colour.
      const c = categories[i]!.colour || FALLBACK_COLOUR;
      const p = document.createElementNS(ns, "path");
      p.style.fill = c;
      p.style.stroke = c;
      p.setAttribute("stroke-width", String(RND));
      p.setAttribute("stroke-linejoin", "round");
      p.style.cursor = "pointer";
      p.addEventListener("click", (e) => {
        e.stopPropagation();
        pinnedRef.current = pinnedRef.current === i ? null : i;
      });
      segsG.append(p);
      paths.push(p);

      const ig = document.createElementNS(ns, "g");
      ig.setAttribute("fill", "none");
      ig.setAttribute("stroke", "#fff");
      ig.setAttribute("stroke-width", "2.2");
      ig.setAttribute("stroke-linecap", "round");
      ig.setAttribute("stroke-linejoin", "round");
      ig.innerHTML = getIconMarkup(categories[i]!.icon);
      icnsG.append(ig);
      iconGs.push(ig);
    }

    // Click background to deselect
    const clearSelection = () => {
      pinnedRef.current = null;
    };
    svg.addEventListener("click", clearSelection);

    const s = stateRef.current;
    s.shown = new Array(N).fill(0);
    s.lift = new Array(N).fill(0);
    s.t0 = performance.now();
    s.last = s.t0;

    function frame(now: number) {
      const dt = Math.min(0.05, (now - s.last) / 1000);
      s.last = now;
      const t = (now - s.t0) / 1000;
      const intro = prefersReduced ? 1 : easeOut3(Math.min(1, t / 1.2));
      const k = prefersReduced ? 1 : 1 - Math.exp(-dt * 7);
      const kl = prefersReduced ? 1 : 1 - Math.exp(-dt * 11);
      const active = pinnedRef.current;

      for (let i = 0; i < N; i++) {
        s.shown[i] = s.shown[i]! + ((targets[i] ?? 0) - s.shown[i]!) * k;
        s.lift[i] = s.lift[i]! + ((active === i ? 1 : 0) - s.lift[i]!) * kl;
      }
      const tot = s.shown.reduce((a, b) => a + b, 0);
      const breath = prefersReduced ? 0 : Math.sin((t * Math.PI * 2) / BREATH_S);

      const sc = 1 + BREATH_K * breath;
      root.setAttribute("transform", `translate(${DC} ${DC}) scale(${sc}) translate(${-DC} ${-DC})`);
      blurEl.setAttribute("stdDeviation", (5 + (3.5 * (breath + 1)) / 2).toFixed(2));

      const vis = s.shown.filter((v) => v > tot * 0.002).length;
      const sweep = intro * Math.PI * 2;
      let acc = 0;

      for (let i = 0; i < N; i++) {
        const span = tot > 0 ? (s.shown[i]! / tot) * Math.PI * 2 : 0;
        const a0 = acc;
        const a1 = Math.min(acc + span, sweep);
        acc += span;
        const g = vis > 1 ? SLICE_GAP / 2 : 0;
        const s0 = a0 + g;
        const s1 = Math.min(a1 - g, s0 + Math.PI * 2 - 0.0005);
        const pEl = paths[i]!;
        const iEl = iconGs[i]!;

        if (s1 - s0 < 0.004) {
          pEl.setAttribute("d", "");
          iEl.style.opacity = "0";
          continue;
        }

        const mid = (s0 + s1) / 2;
        const wave = prefersReduced ? 0 : Math.sin(t * 1.7 - i * 0.78) * WAVE_PX;
        const lft = s.lift[i]!;
        const off = lft * 7;
        const cx = DC + off * Math.sin(mid);
        const cy = DC - off * Math.cos(mid);
        const r0 = R_IN + RND / 2 - lft * 2;
        const r1 = R_OUT - RND / 2 + wave + lft * 12;
        pEl.setAttribute("d", sector(cx, cy, r0, r1, s0, s1));
        pEl.style.opacity = active == null || active === i ? "1" : "0.35";

        const [ix, iy] = polar(cx, cy, (r0 + r1) / 2, mid);
        const iconSc = 0.82 + lft * 0.22;
        iEl.setAttribute("transform", `translate(${ix} ${iy}) scale(${iconSc}) translate(-12 -12)`);
        iEl.style.opacity = s1 - s0 > 0.34 ? String(Math.min(1, (s1 - s0 - 0.34) * 6) * intro) : "0";
      }

      // Center readout
      if (labelRef.current && amountRef.current) {
        const { convert, currency } = displayRef.current;
        if (active != null && (targets[active] ?? 0) > 0) {
          const cat = categories[active]!;
          labelRef.current.textContent = cat.name;
          labelRef.current.style.color = cat.colour || "";
          amountRef.current.textContent = formatWholeMinor(convert(Math.round(s.shown[active]!)), currency);
        } else {
          labelRef.current.textContent = title;
          labelRef.current.style.color = "";
          amountRef.current.textContent = formatWholeMinor(convert(Math.round(tot * intro)), currency);
        }
      }

      rafRef.current = requestAnimationFrame(frame);
    }

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      svg.removeEventListener("click", clearSelection);
      cancelAnimationFrame(rafRef.current);
    };
  }, [categories, N, targets, title]);

  if (N === 0 || totalMinor === 0) return null;

  return (
    <Card className="justify-center bg-linear-to-br from-card to-primary/5">
      <CardContent className="flex justify-center px-4">
        <div className="relative" style={{ width: "min(100%, 340px)", aspectRatio: "1" }}>
          <svg
            ref={svgRef}
            viewBox="0 0 400 400"
            className="absolute inset-0 h-full w-full overflow-visible"
            style={{ touchAction: "manipulation" }}
            role="img"
            aria-label="Category breakdown"
          />
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
            <div
              ref={labelRef}
              className="text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors"
            />
            <div ref={amountRef} className="font-numbers text-2xl font-bold tracking-tight md:text-3xl" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function MonthBody({
  data,
  display,
  kindFilter: filter,
  onKindChange: setFilter,
}: {
  data: MonthResponse;
  display: DisplayCurrency;
  kindFilter: KindFilter;
  onKindChange: (f: KindFilter) => void;
}) {
  const { totals } = data;
  const filteredCats = useMemo(
    () => data.categories.filter((c) => c.type === filter),
    [data.categories, filter],
  );
  const filterTitle = filter === "expense" ? "Expenses" : "Income";
  const filterTotal = filter === "expense" ? totals.expenseMinor : totals.incomeMinor;

  const filteredEntries = useMemo(
    () => data.entries.filter((e) => e.kind === filter),
    [data.entries, filter],
  );
  const days = useMemo(() => groupByDay(filteredEntries), [filteredEntries]);

  const remove = useDeleteEntry();
  const hasEntries = data.entries.length > 0;
  const showBreakdown = hasEntries && filteredCats.length > 0;

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <TotalToggle
          label="Expenses"
          minor={display.convert(totals.expenseMinor)}
          currency={display.currency}
          active={filter === "expense"}
          onClick={() => setFilter("expense")}
          tone="destructive"
          icon={IconArrowDownRight}
        />
        <TotalToggle
          label="Income"
          minor={display.convert(totals.incomeMinor)}
          currency={display.currency}
          active={filter === "income"}
          onClick={() => setFilter("income")}
          tone="positive"
          icon={IconArrowUpRight}
        />
        <div
          className="col-span-2 flex items-center gap-3 rounded-2xl bg-card px-4 py-3 ring-1 ring-foreground/10 md:col-span-1 md:flex-col md:items-start md:justify-between md:py-4"
          data-testid="total-net"
        >
          <span className="flex flex-1 items-center gap-2 text-sm font-medium text-muted-foreground">
            <span className="inline-flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <IconScale aria-hidden size={18} />
            </span>
            Net
          </span>
          <Money
            whole
            minor={display.convert(totals.netMinor)}
            currency={display.currency}
            signed
            className="text-xl font-semibold tracking-tight md:text-3xl"
          />
        </div>
      </section>

      {data.waitingCount > 0 && (
        <p className="flex items-center gap-2 self-start rounded-full bg-chart-4/15 px-3 py-1.5 text-sm text-foreground">
          <IconClockHour4 aria-hidden size={16} className="text-chart-4" />
          {data.waitingCount === 1 ? "1 entry" : `${data.waitingCount} entries`} waiting for a rate
        </p>
      )}

      {(filteredCats.length > 0 || showBreakdown) && (
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
          {filteredCats.length > 0 && (
            <DonutChart
              categories={filteredCats}
              totalMinor={filterTotal}
              display={display}
              title={filterTitle}
            />
          )}
          {showBreakdown && (
            <Breakdown
              title={filterTitle}
              categories={filteredCats}
              totalMinor={filterTotal}
              display={display}
            />
          )}
        </div>
      )}

      {!hasEntries ? (
        <EmptyState
          title="Nothing logged this month"
          action={
            <div className="flex flex-wrap items-center gap-4">
              <Button onClick={() => openCreate("expense")}>Add your first expense</Button>
              <Button variant="link" asChild>
                <Link to="/import">or import a CSV</Link>
              </Button>
            </div>
          }
        />
      ) : filteredEntries.length > 0 ? (
        <section aria-label="Entries" className="flex flex-col gap-4">
          {days.map((day) => (
            <Card key={day.date} className="gap-0 py-0">
              <h3 className="flex items-center justify-between gap-3 border-b bg-muted/50 px-4 py-2.5 text-sm font-semibold">
                <span>{dayLabel(day.date)}</span>
                <Money
                  whole
                  minor={display.convert(day.netMinor)}
                  currency={display.currency}
                  signed
                  className="text-sm font-medium"
                />
              </h3>
              <ul className="divide-y">
                {day.entries.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} onDelete={remove.mutateAsync} display={display} />
                ))}
              </ul>
            </Card>
          ))}
        </section>
      ) : (
        <p className="rounded-2xl bg-muted/60 px-4 py-6 text-center text-sm text-muted-foreground">
          No {filter === "expense" ? "expenses" : "income"} this month.
        </p>
      )}
    </div>
  );
}

const TONES = {
  destructive: {
    tile: "bg-destructive/10 text-destructive",
    active: "bg-destructive/5 ring-2 ring-destructive/60",
  },
  positive: {
    tile: "bg-positive/10 text-positive",
    active: "bg-positive/5 ring-2 ring-positive/60",
  },
} as const;

function TotalToggle({
  label,
  minor,
  currency,
  active,
  onClick,
  tone,
  icon: Glyph,
}: {
  label: string;
  minor: number;
  currency: CurrencyCode;
  active: boolean;
  onClick: () => void;
  tone: keyof typeof TONES;
  icon: Icon;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex flex-col gap-3 rounded-2xl px-4 pt-3.5 pb-4 text-left transition-all",
        "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active
          ? TONES[tone].active
          : "bg-card ring-1 ring-foreground/10 hover:bg-accent/60 hover:ring-foreground/20",
      )}
      data-testid={`total-${label.toLowerCase()}`}
    >
      <span className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <span className={cn("inline-flex size-8 items-center justify-center rounded-full", TONES[tone].tile)}>
          <Glyph aria-hidden size={18} />
        </span>
        {label}
      </span>
      <Money
        whole
        minor={tone === "destructive" ? -minor : minor}
        currency={currency}
        signed
        className="text-xl font-semibold tracking-tight md:text-3xl"
      />
    </button>
  );
}

function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "";
}

function share(part: number, whole: number): number {
  return whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0;
}

/** A thin bar showing a share of the total, filled with the category colour. */
function ShareBar({ value, colour }: { value: number; colour: string | null | undefined }) {
  const style: CSSProperties = { width: `${value}%`, backgroundColor: colour || FALLBACK_COLOUR };
  return (
    <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full transition-[width] duration-500" style={style} />
    </span>
  );
}

function Breakdown({
  title,
  categories,
  totalMinor,
  display,
}: {
  title: string;
  categories: MonthCategory[];
  totalMinor: number;
  display: DisplayCurrency;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { data: expenseCategories } = useCategories("expense");
  const activeExpenseIds = new Set(
    activeCategories(expenseCategories ?? []).flatMap((category) => [
      category.id,
      ...category.children.map((child) => child.id),
    ]),
  );
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section aria-label={`${title} by category`} className="min-w-0">
      <Card className="gap-3 pb-2">
        <CardHeader>
          <CardTitle>
            <h2>{title}</h2>
          </CardTitle>
          <CardDescription>
            By category · <Money whole minor={display.convert(totalMinor)} currency={display.currency} />
          </CardDescription>
        </CardHeader>
        <ul className="flex flex-col px-2">
          {categories.map((cat) => {
            const expandable = cat.children.length > 0;
            const expanded = open.has(cat.id);
            const expenseCategoryId = (id: string) =>
              cat.type === "expense" && activeExpenseIds.has(id) ? id : undefined;
            const line = (
              <>
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate font-medium" title={cat.name}>
                      {cat.name}
                    </span>
                    <span className="shrink-0 font-numbers text-xs text-muted-foreground">
                      {percent(cat.totalMinor, totalMinor)}
                    </span>
                  </span>
                  <ShareBar value={share(cat.totalMinor, totalMinor)} colour={cat.colour} />
                </span>
                <Money
                  whole
                  minor={display.convert(cat.totalMinor)}
                  currency={display.currency}
                  className="max-w-[55%] min-w-20 shrink-0 text-right font-medium whitespace-normal [overflow-wrap:anywhere] md:min-w-28"
                />
                {expandable ? (
                  <IconChevronDown
                    aria-hidden
                    size={16}
                    className={cn(
                      "shrink-0 text-muted-foreground transition-transform",
                      expanded && "rotate-180",
                    )}
                  />
                ) : (
                  <span className="w-4 shrink-0" />
                )}
              </>
            );
            return (
              <li key={cat.id}>
                <div className="flex items-center gap-2 rounded-xl px-2 sm:gap-3">
                  <BreakdownIcon
                    icon={cat.icon}
                    colour={cat.colour}
                    name={cat.name}
                    expenseCategoryId={expenseCategoryId(cat.id)}
                  />
                  {expandable ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggle(cat.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-2.5 text-left transition-colors hover:bg-muted/60 sm:gap-3"
                    >
                      {line}
                    </button>
                  ) : (
                    <div className="flex min-w-0 flex-1 items-center gap-2 py-2.5 sm:gap-3">{line}</div>
                  )}
                </div>
                {expandable && expanded && (
                  <ul className="mr-2 mb-2 ml-6 flex flex-col rounded-xl bg-muted/40 px-2 py-1">
                    {cat.children.map((sub) => (
                      <SubLine
                        key={sub.id}
                        name={sub.name}
                        icon={sub.icon}
                        colour={sub.colour}
                        minor={sub.totalMinor}
                        parentMinor={cat.totalMinor}
                        display={display}
                        expenseCategoryId={expenseCategoryId(sub.id)}
                      />
                    ))}
                    {cat.ownMinor !== 0 && (
                      <SubLine
                        name={`On ${cat.name} itself`}
                        icon={cat.icon}
                        colour={cat.colour}
                        minor={cat.ownMinor}
                        parentMinor={cat.totalMinor}
                        display={display}
                        expenseCategoryId={expenseCategoryId(cat.id)}
                        expenseCategoryName={cat.name}
                      />
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

function BreakdownIcon({
  icon,
  colour,
  name,
  size,
  expenseCategoryId,
  actionLabel,
}: {
  icon: string;
  colour: string;
  name: string;
  size?: "sm";
  expenseCategoryId?: string;
  actionLabel?: string;
}) {
  const badge = <CategoryIcon icon={icon} colour={colour} size={size} />;
  if (!expenseCategoryId) return badge;
  const label = actionLabel ?? `Add expense in ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => openCreate("expense", expenseCategoryId)}
      className={cn(
        "-mx-1 flex min-h-11 shrink-0 items-center rounded-full px-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        size === "sm" && "-mx-2 px-2",
      )}
    >
      {badge}
    </button>
  );
}

function SubLine({
  name,
  icon,
  colour,
  minor,
  parentMinor,
  display,
  expenseCategoryId,
  expenseCategoryName,
}: {
  name: string;
  icon: string;
  colour: string;
  minor: number;
  parentMinor: number;
  display: DisplayCurrency;
  expenseCategoryId?: string;
  expenseCategoryName?: string;
}) {
  return (
    <li className="flex items-center gap-2 py-1.5 text-sm sm:gap-3">
      <BreakdownIcon
        icon={icon}
        colour={colour}
        name={name}
        size="sm"
        expenseCategoryId={expenseCategoryId}
        actionLabel={expenseCategoryName ? `Add expense directly to ${expenseCategoryName}` : undefined}
      />
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={name}>
        {name}
      </span>
      <span className="w-9 shrink-0 text-right font-numbers text-xs text-muted-foreground sm:w-10">
        {percent(minor, parentMinor)}
      </span>
      <Money
        whole
        minor={display.convert(minor)}
        currency={display.currency}
        className="max-w-[50%] min-w-20 shrink-0 text-right whitespace-normal [overflow-wrap:anywhere] md:min-w-28"
      />
      <span className="w-4 shrink-0" />
    </li>
  );
}
