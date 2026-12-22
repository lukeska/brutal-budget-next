import type { CategoryNode } from "@shared/schemas/category";
import {
  type Icon,
  IconArrowDownRight,
  IconArrowLeft,
  IconArrowUpRight,
  IconClockHour4,
  IconScale,
} from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CategoryIcon, ColourDot } from "../../components/CategoryIcon";
import { DisplayMoney } from "../../components/ui/money";
import { Page } from "../../components/ui/page";
import { openEdit } from "../../drawer/store";
import { useCategories } from "../../features/categories/api";
import { useProjectSummary } from "../../features/projects/api";
import { cn } from "../../lib/cn";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectDetail,
});

function useCategoryLookup() {
  const { data } = useCategories();
  return useMemo(() => {
    const map = new Map<string, { name: string; icon: string; colour: string }>();
    for (const parent of data ?? ([] as CategoryNode[])) {
      map.set(parent.id, parent);
      for (const child of parent.children)
        map.set(child.id, { ...child, name: `${parent.name} › ${child.name}` });
    }
    return map;
  }, [data]);
}

const backLink = (
  <Button variant="ghost" size="sm" asChild>
    <Link to="/projects">
      <IconArrowLeft aria-hidden />
      All projects
    </Link>
  </Button>
);

function Stat({
  label,
  icon: Glyph,
  tile,
  className,
  children,
}: {
  label: string;
  icon: Icon;
  tile: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("flex flex-col gap-3 rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10", className)}
    >
      <dt className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <span className={cn("inline-flex size-8 items-center justify-center rounded-full", tile)}>
          <Glyph aria-hidden size={18} />
        </span>
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

function ProjectDetail() {
  const { projectId } = Route.useParams();
  const { data, isPending, isError } = useProjectSummary(projectId);
  const categories = useCategoryLookup();

  if (isPending)
    return (
      <Page title="Project" actions={backLink}>
        <div className="flex flex-col gap-6" aria-busy="true">
          <span className="sr-only">Loading…</span>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="col-span-2 h-28 rounded-2xl md:col-span-1" />
          </div>
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </Page>
    );
  if (isError || !data)
    return (
      <Page title="Project" actions={backLink}>
        <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Couldn't load this project.
        </p>
      </Page>
    );

  const { project, baseCurrency } = data;
  return (
    <Page
      title={
        <span className="flex items-center gap-3">
          <span
            className="inline-flex size-12 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: `color-mix(in oklch, ${project.colour} 15%, transparent)` }}
          >
            <ColourDot colour={project.colour} className="size-4" />
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {project.name}
            {project.archived && <Badge variant="secondary">archived</Badge>}
          </span>
        </span>
      }
      actions={backLink}
    >
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <Stat label="Expenses" icon={IconArrowDownRight} tile="bg-destructive/10 text-destructive">
          <DisplayMoney
            whole
            minor={-data.expenseMinor}
            currency={baseCurrency}
            signed
            className="text-xl font-semibold tracking-tight md:text-2xl"
          />
        </Stat>
        <Stat label="Income" icon={IconArrowUpRight} tile="bg-positive/10 text-positive">
          <DisplayMoney
            whole
            minor={data.incomeMinor}
            currency={baseCurrency}
            signed
            className="text-xl font-semibold tracking-tight md:text-2xl"
          />
        </Stat>
        <Stat
          label="Net"
          icon={IconScale}
          tile="bg-primary/10 text-primary"
          className="col-span-2 bg-linear-to-br from-card to-primary/5 md:col-span-1"
        >
          <DisplayMoney
            whole
            minor={data.netMinor}
            currency={baseCurrency}
            signed
            className="text-2xl font-bold tracking-tight md:text-3xl"
          />
        </Stat>
      </dl>

      <div className="mt-6">
        {data.entries.length === 0 ? (
          <EmptyState title="No entries tagged with this project yet." />
        ) : (
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {data.entries.map((e) => {
                const category = categories.get(e.categoryId ?? "");
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => openEdit(e.id, e.kind === "income" ? "income" : "expense")}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                    >
                      {category ? (
                        <CategoryIcon icon={category.icon} colour={category.colour} className="size-10" />
                      ) : (
                        <span aria-hidden="true" className="size-10 shrink-0 rounded-full bg-muted" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate font-medium">{e.notes || category?.name || "—"}</span>
                        <span className="truncate text-sm text-muted-foreground">
                          <span className="font-numbers">{e.date}</span>
                          {e.notes && category && <> · {category.name}</>}
                        </span>
                      </span>
                      {e.fxState === "waiting" && (
                        <Badge variant="outline" className="text-muted-foreground">
                          <IconClockHour4 aria-hidden />
                          waiting for rate
                        </Badge>
                      )}
                      <DisplayMoney
                        minor={e.kind === "expense" ? -e.amountMinor : e.amountMinor}
                        currency={e.currency}
                        baseMinor={
                          e.baseAmountMinor === null || e.kind !== "expense"
                            ? e.baseAmountMinor
                            : -e.baseAmountMinor
                        }
                        signed
                        className="font-medium"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </Page>
  );
}
