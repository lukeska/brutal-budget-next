import type { Project } from "@shared/schemas/project";
import {
  IconArchive,
  IconArrowBackUp,
  IconFolder,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { EmptyState } from "@/components/EmptyState";
import { FormSheet } from "@/components/FormSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DisplayMoney } from "@/components/ui/money";
import { Page } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { ColourPicker } from "../../components/ColourPicker";
import {
  useCreateProject,
  useDeleteProject,
  useProjects,
  useUpdateProject,
} from "../../features/projects/api";
import { errorMessage } from "../../lib/api";

export const Route = createFileRoute("/projects/")({
  component: ProjectsPage,
});

function ProjectsPage() {
  const { data: projects, isPending, isError } = useProjects();
  const [editing, setEditing] = useState<Project | "new" | null>(null);
  const active = projects?.filter((p) => !p.archived) ?? [];
  const archived = projects?.filter((p) => p.archived) ?? [];

  return (
    <Page
      title="Projects"
      actions={
        <Button size="sm" onClick={() => setEditing("new")}>
          <IconPlus data-icon="inline-start" />
          Add project
        </Button>
      }
    >
      {isPending && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
      )}
      {isError && <p className="text-destructive">Couldn't load projects.</p>}
      {projects && projects.length === 0 && (
        <EmptyState title="No projects yet.">
          Tag expenses and income with a project, such as “Japan trip”, to see its total.
        </EmptyState>
      )}
      {active.length > 0 && <ProjectList projects={active} onEdit={setEditing} />}
      {archived.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">Archived</h2>
          <ProjectList projects={archived} onEdit={setEditing} />
        </section>
      )}
      {editing && (
        <ProjectSheet
          key={editing === "new" ? "new" : editing.id}
          project={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

function ProjectList({ projects, onEdit }: { projects: Project[]; onEdit: (p: Project) => void }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {projects.map((p) => (
        <li key={p.id}>
          <Card
            size="sm"
            className={cn(
              "flex-row items-center gap-2 pr-2 pl-4 transition-colors hover:bg-muted/40",
              p.archived && "opacity-60",
            )}
          >
            <Link
              to="/projects/$projectId"
              params={{ projectId: p.id }}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-xl"
                style={{
                  color: p.colour,
                  backgroundColor: `color-mix(in oklch, ${p.colour} 15%, transparent)`,
                }}
              >
                <IconFolder className="size-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  {p.archived && <Badge variant="outline">archived</Badge>}
                </span>
                <DisplayMoney
                  whole
                  minor={p.netMinor}
                  currency={p.baseCurrency}
                  signed
                  className="text-xl font-semibold"
                />
              </span>
            </Link>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onEdit(p)}
              aria-label={`Edit ${p.name}`}
              title="Edit"
            >
              <IconPencil />
            </Button>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function ProjectSheet({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const [name, setName] = useState(project?.name ?? "");
  const [colour, setColour] = useState<string | null>(project?.colour ?? null);
  const create = useCreateProject();
  const update = useUpdateProject();
  const remove = useDeleteProject();
  const busy = create.isPending || update.isPending || remove.isPending;

  async function run(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      if (done) toast(done);
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !colour) {
      toast(!name.trim() ? "Give it a name" : "Pick a colour");
      return;
    }
    void run(() =>
      project
        ? update.mutateAsync({ id: project.id, version: project.version, name: name.trim(), colour })
        : create.mutateAsync({ id: uuidv7(), name: name.trim(), colour }),
    );
  }

  return (
    <FormSheet
      open
      onClose={onClose}
      title={project ? `Edit ${project.name}` : "New project"}
      footer={
        <Button type="submit" form="project-form" className="w-full" disabled={busy}>
          Save
        </Button>
      }
    >
      <form id="project-form" onSubmit={submit}>
        <FieldGroup className="gap-6">
          <Field>
            <FieldLabel htmlFor="project-name">Name</FieldLabel>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
              autoComplete="off"
            />
          </Field>
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Colour</FieldLegend>
            <ColourPicker value={colour} onChange={setColour} />
          </FieldSet>
        </FieldGroup>
      </form>
      {project && (
        <div className="mt-8 flex flex-col gap-4">
          <FieldSeparator />
          <div className="flex flex-col items-start gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                run(
                  () =>
                    update.mutateAsync({
                      id: project.id,
                      version: project.version,
                      archived: !project.archived,
                    }),
                  project.archived ? `${project.name} restored` : `${project.name} archived`,
                )
              }
            >
              {project.archived ? (
                <IconArrowBackUp data-icon="inline-start" />
              ) : (
                <IconArchive data-icon="inline-start" />
              )}
              {project.archived ? "Restore" : "Archive"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Archived projects leave the entry picker; their entries keep the tag.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2">
            {project.entryCount === 0 ? (
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() =>
                  run(
                    () => remove.mutateAsync({ id: project.id, version: project.version }),
                    `${project.name} deleted`,
                  )
                }
              >
                <IconTrash data-icon="inline-start" />
                Delete
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                Used by entries, so it can't be deleted — archive it instead.
              </p>
            )}
          </div>
        </div>
      )}
    </FormSheet>
  );
}
