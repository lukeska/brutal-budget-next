import type { Category, CategoryType } from "@shared/schemas/category";
import { IconCheck } from "@tabler/icons-react";
import type { CSSProperties } from "react";
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CategoryIcon } from "../components/CategoryIcon";
import { activeCategories, useCategories } from "../features/categories/api";

type CategoryPickerProps = {
  type: CategoryType;
  value: string;
  onChange: (categoryId: string) => void;
  /** The partner's most used categories for this type, most used first. */
  topIds: string[];
  error?: string;
};

/** The category's colour as a CSS variable, so tints can be mixed from it in classes. */
function tint(category: Category): CSSProperties {
  return { "--chip": category.colour } as CSSProperties;
}

/** A one-tap rounded pill tinted with the category's colour; the selected one is ringed and checked. */
function CategoryChip({
  category,
  selected,
  onSelect,
}: {
  category: Category;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      style={tint(category)}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-all md:min-h-9",
        "border-[color-mix(in_oklch,var(--chip)_30%,transparent)] bg-[color-mix(in_oklch,var(--chip)_12%,transparent)]",
        "hover:bg-[color-mix(in_oklch,var(--chip)_20%,transparent)]",
        "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        selected &&
          "border-(--chip) bg-[color-mix(in_oklch,var(--chip)_24%,transparent)] ring-2 ring-(--chip) ring-offset-2 ring-offset-background",
      )}
    >
      {selected ? (
        <IconCheck className="size-4 text-(--chip)" stroke={2.5} aria-hidden="true" />
      ) : (
        <CategoryIcon icon={category.icon} colour={category.colour} variant="plain" size="sm" />
      )}
      <span className="truncate">{category.name}</span>
    </button>
  );
}

function CategoryRow({
  category,
  selected,
  onSelect,
  indent,
}: {
  category: Category;
  selected: boolean;
  onSelect: () => void;
  indent?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      style={tint(category)}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left text-sm transition-colors hover:bg-muted",
        "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        indent && "pl-10",
        selected &&
          "bg-[color-mix(in_oklch,var(--chip)_14%,transparent)] font-medium hover:bg-[color-mix(in_oklch,var(--chip)_20%,transparent)]",
      )}
    >
      <CategoryIcon icon={category.icon} colour={category.colour} size="sm" className="rounded-full" />
      <span className="flex-1 truncate">{category.name}</span>
      {selected && <IconCheck className="size-4 text-(--chip)" stroke={2.5} aria-hidden="true" />}
    </button>
  );
}

/**
 * Category is required and never preselected. The partner's most used categories sit on top as
 * one-tap chips; below them the full list, subcategories indented under their parent.
 */
export function CategoryPicker({ type, value, onChange, topIds, error }: CategoryPickerProps) {
  const { data, isPending, isError } = useCategories(type);
  const tree = activeCategories(data ?? []);
  const byId = new Map<string, Category>();
  for (const parent of tree) {
    byId.set(parent.id, parent);
    for (const child of parent.children) byId.set(child.id, child);
  }
  const chips = topIds
    .map((id) => byId.get(id))
    .filter((c): c is Category => c !== undefined)
    .slice(0, 5);

  return (
    <FieldSet className="m-0 min-w-0 gap-3 border-0 p-0">
      <FieldLegend variant="label" className="mb-2">
        Category
      </FieldLegend>
      {chips.length > 0 && (
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-1">
          <legend className="sr-only">Most used categories</legend>
          {chips.map((c) => (
            <CategoryChip key={c.id} category={c} selected={c.id === value} onSelect={() => onChange(c.id)} />
          ))}
        </fieldset>
      )}
      {isPending && (
        <div className="flex flex-col gap-2">
          <span className="sr-only">Loading categories…</span>
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-2/3" />
        </div>
      )}
      {isError && <p className="text-sm text-destructive">Couldn't load categories</p>}
      {!isPending && !isError && tree.length === 0 && (
        <p className="rounded-xl bg-muted px-3 py-2.5 text-sm text-muted-foreground">
          No {type} categories yet — add one in Categories.
        </p>
      )}
      {tree.length > 0 && (
        <ul
          aria-label="All categories"
          className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-2xl border bg-card p-1"
        >
          {tree.map((parent) => (
            <li key={parent.id}>
              <CategoryRow
                category={parent}
                selected={parent.id === value}
                onSelect={() => onChange(parent.id)}
              />
              {parent.children.length > 0 && (
                <ul className="flex flex-col gap-0.5 pt-0.5">
                  {parent.children.map((child) => (
                    <li key={child.id}>
                      <CategoryRow
                        category={child}
                        indent
                        selected={child.id === value}
                        onSelect={() => onChange(child.id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <FieldError>{error}</FieldError>}
    </FieldSet>
  );
}
