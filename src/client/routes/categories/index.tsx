import type { Category, CategoryNode, CategoryType } from "@shared/schemas/category";
import {
  IconArchive,
  IconArrowBackUp,
  IconArrowMerge,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { EmptyState } from "@/components/EmptyState";
import { FormSheet } from "@/components/FormSheet";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Page } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { CategoryIcon } from "../../components/CategoryIcon";
import { ColourPicker } from "../../components/ColourPicker";
import { IconPicker } from "../../components/IconPicker";
import {
  useCategories,
  useCreateCategory,
  useDeleteCategory,
  useMergeCategory,
  useUpdateCategory,
} from "../../features/categories/api";
import { errorMessage } from "../../lib/api";

export const Route = createFileRoute("/categories/")({
  component: CategoriesPage,
});

const TYPES = [
  { value: "expense", label: "Expenses" },
  { value: "income", label: "Income" },
] as const;

/** What the sheet is doing: adding a top-level category, a subcategory, or editing one. */
type Editing =
  | { mode: "create"; parent: CategoryNode | null }
  | { mode: "edit"; category: Category; parent: CategoryNode | null; node: CategoryNode | null };

function CategoriesPage() {
  const [type, setType] = useState<CategoryType>("expense");
  const { data: tree, isPending, isError } = useCategories(type);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [merging, setMerging] = useState<{ source: Category; node: CategoryNode | null } | null>(null);

  const active = tree?.filter((c) => !c.archived) ?? [];
  const archived = tree?.filter((c) => c.archived) ?? [];

  return (
    <Page
      title="Categories"
      actions={
        <Button size="sm" onClick={() => setEditing({ mode: "create", parent: null })}>
          <IconPlus data-icon="inline-start" />
          Add category
        </Button>
      }
    >
      <Segmented
        options={TYPES}
        value={type}
        onChange={setType}
        aria-label="Category type"
        className="mb-6 max-w-xs"
      />
      {isPending && (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
        </div>
      )}
      {isError && <p className="text-destructive">Couldn't load categories.</p>}
      {tree && tree.length === 0 && <EmptyState title={`No ${type} categories yet.`} />}
      {active.length > 0 && <CategoryTree nodes={active} onEdit={setEditing} />}
      {archived.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">Archived</h2>
          <CategoryTree nodes={archived} onEdit={setEditing} />
        </section>
      )}

      {editing && (
        <CategorySheet
          key={editing.mode === "edit" ? editing.category.id : `new-${editing.parent?.id ?? "top"}`}
          type={type}
          editing={editing}
          onClose={() => setEditing(null)}
          onMerge={(source, node) => {
            setEditing(null);
            setMerging({ source, node });
          }}
        />
      )}
      {merging && tree && (
        <MergeSheet
          source={merging.source}
          node={merging.node}
          tree={tree}
          onClose={() => setMerging(null)}
        />
      )}
    </Page>
  );
}

function CategoryTree({ nodes, onEdit }: { nodes: CategoryNode[]; onEdit: (e: Editing) => void }) {
  return (
    <ul className="flex flex-col gap-3">
      {nodes.map((node) => (
        <li key={node.id}>
          <Card size="sm" className="gap-0 py-1">
            <Row
              category={node}
              onEdit={() => onEdit({ mode: "edit", category: node, parent: null, node })}
              extra={
                !node.archived && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Add subcategory to ${node.name}`}
                    title="Add subcategory"
                    onClick={() => onEdit({ mode: "create", parent: node })}
                  >
                    <IconPlus />
                  </Button>
                )
              }
            />
            {node.children.length > 0 && (
              <ul className="mx-3 mb-2 flex flex-col rounded-xl bg-muted/40 py-1 pl-4">
                {node.children.map((child) => (
                  <li key={child.id}>
                    <Row
                      category={child}
                      small
                      colour={node.colour}
                      onEdit={() => onEdit({ mode: "edit", category: child, parent: node, node: null })}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Row({
  category,
  small,
  colour,
  onEdit,
  extra,
}: {
  category: Category;
  small?: boolean;
  /** Override for the icon colour (subcategories show their parent's). */
  colour?: string | null;
  onEdit: () => void;
  extra?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3",
        small ? "py-1 pr-1" : "py-2 pr-2 pl-3",
        category.archived && "opacity-60",
      )}
    >
      <CategoryIcon
        icon={category.icon}
        colour={category.colour ?? colour}
        size={small ? "sm" : "md"}
        className={small ? "rounded-lg" : "rounded-xl"}
      />
      <Link
        to="/categories/$categoryId"
        params={{ categoryId: category.id }}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
          small ? "text-sm" : "text-base font-medium",
        )}
      >
        <span className="truncate">{category.name}</span>
        {category.archived && <Badge variant="outline">archived</Badge>}
      </Link>
      <Badge variant="secondary" className="font-numbers" title="Entries">
        {category.entryCount}
      </Badge>
      {extra}
      <Button
        variant="ghost"
        size={small ? "icon-sm" : "icon"}
        onClick={onEdit}
        aria-label={`Edit ${category.name}`}
        title="Edit"
      >
        <IconPencil />
      </Button>
    </div>
  );
}

function CategorySheet({
  type,
  editing,
  onClose,
  onMerge,
}: {
  type: CategoryType;
  editing: Editing;
  onClose: () => void;
  onMerge: (source: Category, node: CategoryNode | null) => void;
}) {
  const existing = editing.mode === "edit" ? editing.category : null;
  const parent = editing.parent;
  const isSub = parent !== null;
  const [name, setName] = useState(existing?.name ?? "");
  const [icon, setIcon] = useState<string | null>(existing?.icon ?? parent?.icon ?? null);
  const [colour, setColour] = useState<string | null>(existing?.colour ?? null);
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const remove = useDeleteCategory();
  const busy = create.isPending || update.isPending || remove.isPending;
  const shownColour = isSub ? parent.colour : colour;

  const fail = (err: unknown) => toast(errorMessage(err));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !icon || (!isSub && !colour)) {
      toast(!name.trim() ? "Give it a name" : !icon ? "Pick an icon" : "Pick a colour");
      return;
    }
    try {
      if (existing) {
        await update.mutateAsync({
          id: existing.id,
          version: existing.version,
          name: name.trim(),
          icon,
          ...(isSub || !colour ? {} : { colour }),
        });
      } else {
        await create.mutateAsync({
          id: uuidv7(),
          type,
          parentId: parent?.id ?? null,
          name: name.trim(),
          icon,
          ...(isSub || !colour ? {} : { colour }),
        });
      }
      onClose();
    } catch (err) {
      fail(err);
    }
  }

  async function toggleArchive() {
    if (!existing) return;
    try {
      await update.mutateAsync({ id: existing.id, version: existing.version, archived: !existing.archived });
      toast(existing.archived ? `${existing.name} restored` : `${existing.name} archived`);
      onClose();
    } catch (err) {
      fail(err);
    }
  }

  async function destroy() {
    if (!existing) return;
    try {
      await remove.mutateAsync({ id: existing.id, version: existing.version });
      toast(`${existing.name} deleted`);
      onClose();
    } catch (err) {
      fail(err);
    }
  }

  const hasChildren = editing.mode === "edit" && (editing.node?.children.length ?? 0) > 0;
  const deletable = existing !== null && existing.entryCount === 0 && !hasChildren;
  const title = existing
    ? `Edit ${existing.name}`
    : isSub
      ? `New subcategory of ${parent.name}`
      : "New category";

  return (
    <FormSheet
      open
      onClose={onClose}
      title={title}
      footer={
        <Button type="submit" form="category-form" className="w-full" disabled={busy}>
          Save
        </Button>
      }
    >
      <form id="category-form" onSubmit={submit}>
        <FieldGroup className="gap-6">
          <div className="flex items-end gap-3">
            {icon && <CategoryIcon icon={icon} colour={shownColour} size="lg" className="rounded-2xl" />}
            <Field className="flex-1">
              <FieldLabel htmlFor="category-name">Name</FieldLabel>
              <Input
                id="category-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                required
                autoComplete="off"
              />
            </Field>
          </div>
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Icon</FieldLegend>
            <IconPicker value={icon} onChange={setIcon} colour={shownColour} />
          </FieldSet>
          {isSub ? (
            <FieldDescription>Subcategories always use the colour of {parent.name}.</FieldDescription>
          ) : (
            <FieldSet className="gap-2">
              <FieldLegend variant="label">Colour</FieldLegend>
              <ColourPicker value={colour} onChange={setColour} />
            </FieldSet>
          )}
        </FieldGroup>
      </form>

      {existing && (
        <div className="mt-8 flex flex-col gap-4">
          <FieldSeparator />
          <div className="flex flex-col items-start gap-2">
            <Button variant="outline" size="sm" onClick={toggleArchive} disabled={busy}>
              {existing.archived ? (
                <IconArrowBackUp data-icon="inline-start" />
              ) : (
                <IconArchive data-icon="inline-start" />
              )}
              {existing.archived ? "Restore" : "Archive"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Archived categories leave the entry picker but stay in history and statistics.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onMerge(existing, editing.mode === "edit" ? editing.node : null)}
              disabled={busy}
            >
              <IconArrowMerge data-icon="inline-start" />
              Merge into another category…
            </Button>
          </div>
          <div className="flex flex-col items-start gap-2">
            {deletable ? (
              <Button variant="destructive" size="sm" onClick={destroy} disabled={busy}>
                <IconTrash data-icon="inline-start" />
                Delete
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                {hasChildren
                  ? "Has subcategories, so it can't be deleted."
                  : "Used by entries, so it can't be deleted — archive or merge it instead."}
              </p>
            )}
          </div>
        </div>
      )}
    </FormSheet>
  );
}

/** Confirms merging a category into another one (and deleting it), with a choice of target. */
function MergeSheet({
  source,
  node,
  tree,
  onClose,
}: {
  source: Category;
  node: CategoryNode | null;
  tree: CategoryNode[];
  onClose: () => void;
}) {
  const merge = useMergeCategory();
  const hasChildren = (node?.children.length ?? 0) > 0;
  // A category with subcategories can only go into a top-level category (two levels at most).
  const options = tree
    .filter((p) => p.id !== source.id && !p.archived)
    .flatMap((p) => [
      { id: p.id, label: p.name },
      ...(hasChildren
        ? []
        : p.children
            .filter((c) => c.id !== source.id && !c.archived)
            .map((c) => ({ id: c.id, label: `${p.name} › ${c.name}` }))),
    ]);
  const [targetId, setTargetId] = useState(options[0]?.id ?? "");
  const target = options.find((o) => o.id === targetId);

  async function confirm() {
    if (!targetId) return;
    try {
      const result = await merge.mutateAsync({ id: source.id, targetId, version: source.version });
      toast(`Moved ${result.movedEntries} entries into ${target?.label ?? "the category"}`);
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Merge {source.name}</AlertDialogTitle>
          <AlertDialogDescription>
            Every entry in {source.name}
            {hasChildren ? " and its subcategories" : ""} moves to the category you pick, then {source.name}{" "}
            is deleted. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            There is no other category of this type to merge into.
          </p>
        ) : (
          <Field>
            <FieldLabel htmlFor="merge-target">Merge into</FieldLabel>
            <NativeSelect id="merge-target" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={!targetId || merge.isPending}>
            Merge and delete {source.name}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
