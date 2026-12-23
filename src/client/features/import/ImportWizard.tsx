import { type CurrencyCode, formatMinor } from "@shared/money";
import type { CategoryNode } from "@shared/schemas/category";
import { type CsvRow, matchKey } from "@shared/schemas/csv";
import type { Project } from "@shared/schemas/project";
import { IconArrowRight, IconCircleCheck, IconFileSpreadsheet, IconHistory } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { type ChangeEvent, type ReactNode, useEffect, useMemo, useState } from "react";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "../../lib/api";
import { cn } from "../../lib/cn";
import { useAccounts } from "../accounts/api";
import { useCategories } from "../categories/api";
import { useProjects } from "../projects/api";
import { useSettings } from "../settings/api";
import {
  type CommitSummary,
  checkRows,
  commitRows,
  createBatch,
  fillRates,
  undoPreview,
  useImportBatches,
  useRefreshAfterImport,
  useUndoBatch,
} from "./api";
import {
  buildRows,
  matchAccount,
  matchPartner,
  type ParsedFile,
  parseCsvFile,
  type RowError,
  rateWindowsForRows,
} from "./parse";

type Stage =
  | { kind: "mapping" }
  | { kind: "checking"; done: number; total: number }
  | { kind: "preview" }
  | { kind: "committing"; label: string; done: number; total: number }
  | { kind: "done"; summary: CommitSummary };

/** The checked rows behind the preview; kept while committing so a failed commit can be retried. */
interface PreviewData {
  rows: CsvRow[];
  buildErrors: RowError[];
  /** Row numbers already stored. */
  existing: Set<number>;
  payrollMatches: Set<number>;
}

const PREVIEW_LIMIT = 100;

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function Section({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {icon}
          <h2 className="text-lg font-semibold">{title}</h2>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function ProgressBar({ label, done, total }: { label: string; done: number; total: number }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
        {label} <span className="font-numbers font-medium text-foreground">{pct}%</span>
      </p>
      <Progress value={pct} aria-label={label} aria-valuetext={`${done} of ${total}`} />
    </div>
  );
}

function ErrorList({ errors }: { errors: RowError[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-destructive">{plural(errors.length, "row")} can't be imported</p>
      <ul
        className="max-h-64 overflow-y-auto rounded-xl border bg-destructive/5 text-sm"
        aria-label="Rows with errors"
      >
        {errors.map((e) => (
          <li key={e.rowNumber} className="flex items-start gap-3 border-b px-3 py-2 last:border-b-0">
            <Badge variant="destructive" className="font-numbers shrink-0">
              Row {e.rowNumber}
            </Badge>
            <span>{e.messages.join("; ")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Names in the file that don't exist yet and will be created on import. */
function newNames(rows: CsvRow[], tree: CategoryNode[], projects: Project[]) {
  const parents = new Map(tree.map((c) => [`${c.type}|${matchKey(c.name)}`, c]));
  const categories = new Set<string>();
  const subcategories = new Set<string>();
  const newProjects = new Set<string>();
  const projectKeys = new Set(projects.map((p) => matchKey(p.name)));
  const seen = new Set<string>();
  for (const r of rows) {
    const parent = parents.get(`${r.type}|${matchKey(r.categoryPath.parent)}`);
    const parentLabel = r.categoryPath.parent;
    if (!parent && !seen.has(`${r.type}|${matchKey(parentLabel)}`)) {
      seen.add(`${r.type}|${matchKey(parentLabel)}`);
      categories.add(parentLabel);
    }
    const child = r.categoryPath.child;
    if (child) {
      const exists = parent?.children.some((c) => matchKey(c.name) === matchKey(child));
      const key = `${r.type}|${matchKey(parentLabel)}|${matchKey(child)}`;
      if (!exists && !seen.has(key)) {
        seen.add(key);
        subcategories.add(`${parentLabel} › ${child}`);
      }
    }
    if (r.projectName && !projectKeys.has(matchKey(r.projectName))) {
      projectKeys.add(matchKey(r.projectName));
      newProjects.add(r.projectName);
    }
  }
  return { categories: [...categories], subcategories: [...subcategories], projects: [...newProjects] };
}

export function ImportWizard() {
  const { data: accounts = [] } = useAccounts();
  const { data: settings } = useSettings();
  const { data: tree = [] } = useCategories();
  const { data: projects = [] } = useProjects();
  const refresh = useRefreshAfterImport();

  const [file, setFile] = useState<ParsedFile | null>(null);
  const [reading, setReading] = useState(false);
  const [accountMap, setAccountMap] = useState<Record<string, string>>({});
  const [partnerMap, setPartnerMap] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<Stage>({ kind: "mapping" });
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const activeAccounts = useMemo(() => accounts.filter((a) => a.archivedAt === null), [accounts]);
  const currencies = useMemo(
    () => new Map<string, CurrencyCode>(accounts.map((a) => [a.id, a.currency])),
    [accounts],
  );
  const people = useMemo(() => {
    if (!settings) return [];
    const list: { id: string; name: string; email?: string }[] = [settings.me];
    if (settings.partner) list.push(settings.partner);
    return list;
  }, [settings]);

  // Accounts and partners may finish loading after the file is read: fill in matches for names still unmapped.
  useEffect(() => {
    if (!file) return;
    setAccountMap((m) => {
      const missing = file.accountNames.filter((n) => !m[n]);
      if (missing.length === 0) return m;
      const filled = { ...m };
      for (const n of missing) filled[n] = matchAccount(n, activeAccounts) ?? "";
      return filled;
    });
    setPartnerMap((m) => {
      const missing = file.partners.filter((p) => !m[p]);
      if (missing.length === 0) return m;
      const filled = { ...m };
      for (const p of missing) filled[p] = matchPartner(p, people) ?? "";
      return filled;
    });
  }, [file, activeAccounts, people]);

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    // Cleared so choosing the same file again (e.g. after editing it) reads it again.
    event.target.value = "";
    if (!chosen) return;
    setReading(true);
    setFailure(null);
    setBatchId(null);
    setSkipInvalid(false);
    setStage({ kind: "mapping" });
    setPreview(null);
    try {
      const parsed = await parseCsvFile(chosen);
      setFile(parsed);
      setAccountMap(
        Object.fromEntries(parsed.accountNames.map((n) => [n, matchAccount(n, activeAccounts) ?? ""])),
      );
      setPartnerMap(Object.fromEntries(parsed.partners.map((p) => [p, matchPartner(p, people) ?? ""])));
    } catch {
      setFile(null);
      setFailure("This file couldn't be read. Save it as UTF-8 CSV and try again.");
    } finally {
      setReading(false);
    }
  }

  const mapped =
    !!file?.accountNames.every((n) => accountMap[n]) &&
    file.partners.every((p) => partnerMap[p]) &&
    file.rows.length > 0;

  async function runCheck() {
    if (!file) return;
    setFailure(null);
    const { rows, errors } = buildRows(file.rows, {
      accounts: accountMap,
      partners: partnerMap,
      accountCurrencies: currencies,
    });
    setStage({ kind: "checking", done: 0, total: rows.length });
    try {
      const results = await checkRows(rows, (done, total) => setStage({ kind: "checking", done, total }));
      const existing = new Set(results.filter((r) => r.exists).map((r) => r.rowNumber));
      const payrollMatches = new Set(results.filter((r) => r.possiblePayrollMatch).map((r) => r.rowNumber));
      setPreview({ rows, buildErrors: errors, existing, payrollMatches });
      setStage({ kind: "preview" });
    } catch (err) {
      setStage({ kind: "mapping" });
      setFailure(errorMessage(err, "The duplicate check failed — try again"));
    }
  }

  async function runCommit(rows: CsvRow[], existing: ReadonlySet<number>) {
    if (!file || !settings) return;
    // Rows the preview found already stored are not sent again; the server would only skip them.
    const fresh = rows.filter((r) => !existing.has(r.rowNumber));
    setFailure(null);
    setStage({ kind: "committing", label: "Importing", done: 0, total: fresh.length });
    try {
      let id = batchId;
      if (!id) {
        const batch = await createBatch({
          fileName: file.fileName,
          fileSha256: file.fileSha256,
          rowCount: rows.length,
        });
        id = batch.id;
        setBatchId(id);
      }
      const windows = rateWindowsForRows(fresh, currencies, settings.household.baseCurrency);
      if (windows.length > 0) {
        await fillRates(windows, (done, total) =>
          setStage({ kind: "committing", label: "Fetching exchange rates", done, total }),
        );
      }
      const summary = await commitRows(id, fresh, (done, total) =>
        setStage({ kind: "committing", label: "Importing", done, total }),
      );
      setStage({
        kind: "done",
        summary: { ...summary, skipped: summary.skipped + (rows.length - fresh.length) },
      });
    } catch (err) {
      setFailure(
        `${errorMessage(err, "The import stopped")}. Try again: rows already stored are skipped, never doubled.`,
      );
      setStage({ kind: "preview" });
    } finally {
      refresh();
    }
  }

  const allErrors = useMemo(() => {
    const parseErrors = file?.errors ?? [];
    return [...parseErrors, ...(preview?.buildErrors ?? [])].sort((a, b) => a.rowNumber - b.rowNumber);
  }, [file, preview]);

  return (
    <div className="flex flex-col gap-6">
      <Section
        title="Choose a file"
        icon={<IconFileSpreadsheet aria-hidden size={20} className="text-primary" />}
        description="A CSV file with a header row, in the format described in the README (date, type, amount, currency, category, partner and optional columns). Transfers and accounts are never imported."
      >
        <Field>
          <FieldLabel htmlFor="import-file">CSV file</FieldLabel>
          <Input
            id="import-file"
            type="file"
            accept=".csv,text/csv"
            onChange={onFile}
            disabled={reading || stage.kind === "checking" || stage.kind === "committing"}
            className="cursor-pointer pt-2 file:mr-3 file:h-auto file:cursor-pointer file:text-primary md:pt-1.5"
          />
          {reading && <FieldDescription>Reading…</FieldDescription>}
        </Field>
        {file?.fileError && <p className="text-sm text-destructive">{file.fileError}</p>}
        {file && !file.fileError && (
          <p className="flex items-center gap-2 text-sm">
            <IconCircleCheck aria-hidden size={18} className="shrink-0 text-positive" />
            <span>
              <span className="font-numbers font-medium">{file.rows.length.toLocaleString()}</span> valid rows
              in {file.fileName}
            </span>
          </p>
        )}
        {file && <ErrorList errors={allErrors} />}
      </Section>

      {file && !file.fileError && file.rows.length > 0 && stage.kind !== "done" && (
        <Section
          title="Match accounts and partners"
          description="Pick the account and partner each name in the file belongs to."
        >
          {activeAccounts.length === 0 && (
            <p className="text-sm text-destructive">
              Import never creates accounts.{" "}
              <Link to="/accounts" className="underline underline-offset-4">
                Add an account
              </Link>{" "}
              first.
            </p>
          )}
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            {file.accountNames.map((name, index) => {
              const id = `map-account-${index}`;
              return (
                <Field key={`a-${name}`}>
                  <FieldLabel htmlFor={id}>
                    {name === "" ? "Rows with no account" : `Account “${name}”`}
                  </FieldLabel>
                  <NativeSelect
                    id={id}
                    value={accountMap[name] ?? ""}
                    onChange={(e) => {
                      setAccountMap((m) => ({ ...m, [name]: e.target.value }));
                      setStage({ kind: "mapping" });
                    }}
                    disabled={stage.kind !== "mapping" && stage.kind !== "preview"}
                  >
                    <option value="">Choose an account</option>
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              );
            })}
            {file.partners.map((value, index) => {
              const id = `map-partner-${index}`;
              return (
                <Field key={`p-${value}`}>
                  <FieldLabel htmlFor={id}>
                    {value === "" ? "Rows with no partner" : `Partner “${value}”`}
                  </FieldLabel>
                  <NativeSelect
                    id={id}
                    value={partnerMap[value] ?? ""}
                    onChange={(e) => {
                      setPartnerMap((m) => ({ ...m, [value]: e.target.value }));
                      setStage({ kind: "mapping" });
                    }}
                    disabled={stage.kind !== "mapping" && stage.kind !== "preview"}
                  >
                    <option value="">Choose a partner</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              );
            })}
          </FieldGroup>
          {stage.kind === "checking" ? (
            <ProgressBar label="Checking for duplicates" done={stage.done} total={stage.total} />
          ) : (
            <div>
              <Button onClick={runCheck} disabled={!mapped || stage.kind === "committing"}>
                Check for duplicates
              </Button>
            </div>
          )}
        </Section>
      )}

      {(stage.kind === "preview" || stage.kind === "committing") && preview && (
        <Preview
          preview={preview}
          errorCount={allErrors.length}
          tree={tree}
          projects={projects}
          skipInvalid={skipInvalid}
          onSkipInvalid={setSkipInvalid}
          committing={stage.kind === "committing" ? stage : null}
          onConfirm={(includePayroll) =>
            runCommit(
              includePayroll
                ? preview.rows.map((row) =>
                    preview.payrollMatches.has(row.rowNumber) ? { ...row, allowPayrollMatch: true } : row,
                  )
                : preview.rows,
              includePayroll ? preview.existing : new Set([...preview.existing, ...preview.payrollMatches]),
            )
          }
        />
      )}

      {failure && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {failure}
        </p>
      )}

      {stage.kind === "done" && (
        <Section title="Done" icon={<IconCircleCheck aria-hidden size={20} className="text-positive" />}>
          <p className="text-lg">
            Imported{" "}
            <span className="font-numbers">{plural(stage.summary.inserted, "entry", "entries")}</span>
            {stage.summary.skipped > 0 && (
              <>
                , skipped <span className="font-numbers">{stage.summary.skipped.toLocaleString()}</span>{" "}
                already imported
              </>
            )}
            .
          </p>
          {stage.summary.failed.length > 0 && (
            <ErrorList
              errors={stage.summary.failed.map((f) => ({ rowNumber: f.rowNumber, messages: [f.message] }))}
            />
          )}
          <div>
            <Button asChild>
              <Link to="/">
                Open the month view
                <IconArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        </Section>
      )}

      <ImportHistory />
    </div>
  );
}

function Preview(props: {
  preview: PreviewData;
  errorCount: number;
  tree: CategoryNode[];
  projects: Project[];
  skipInvalid: boolean;
  onSkipInvalid: (value: boolean) => void;
  committing: { label: string; done: number; total: number } | null;
  onConfirm: (includePayroll: boolean) => void;
}) {
  const { preview, errorCount, committing } = props;
  const [includePayroll, setIncludePayroll] = useState(false);
  const { rows } = preview;
  const existing = includePayroll
    ? preview.existing
    : new Set([...preview.existing, ...preview.payrollMatches]);
  const fresh = rows.length - rows.filter((r) => existing.has(r.rowNumber)).length;
  const names = useMemo(() => newNames(rows, props.tree, props.projects), [rows, props.tree, props.projects]);
  const newKeys = new Set([...names.categories, ...names.subcategories, ...names.projects].map(matchKey));
  const blocked = errorCount > 0 && !props.skipInvalid;

  return (
    <Section title="Preview">
      <dl className="grid grid-cols-3 gap-3" aria-label="Import summary">
        {[
          ["New", fresh],
          ["Already imported", preview.existing.size],
          ["Errors", errorCount],
        ].map(([label, n]) => (
          <div
            key={label}
            className={cn(
              "flex flex-col gap-1 rounded-xl bg-muted/60 px-3 py-3",
              label === "Errors" && Number(n) > 0 && "bg-destructive/10",
            )}
          >
            <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
            <dd
              className={cn(
                "font-numbers text-2xl font-semibold sm:text-3xl",
                label === "New" && Number(n) > 0 && "text-primary",
                label === "Errors" && Number(n) > 0 && "text-destructive",
              )}
            >
              {Number(n).toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
      {preview.payrollMatches.size > 0 && (
        <div className="space-y-2 rounded-xl border p-3 text-sm">
          <p>
            {plural(preview.payrollMatches.size, "row matches", "rows match")} an existing payroll deposit by
            date, account, and amount. These rows are skipped by default.
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includePayroll}
              disabled={!!committing}
              onChange={(event) => setIncludePayroll(event.target.checked)}
            />
            Import these rows as separate deposits
          </label>
        </div>
      )}

      {(names.categories.length > 0 || names.subcategories.length > 0 || names.projects.length > 0) && (
        <div className="flex flex-col gap-1 rounded-xl border border-dashed px-4 py-3 text-sm">
          <p className="font-medium">Will be created:</p>
          {names.categories.length > 0 && (
            <p>
              <span className="text-muted-foreground">Categories:</span> {names.categories.join(", ")}
            </p>
          )}
          {names.subcategories.length > 0 && (
            <p>
              <span className="text-muted-foreground">Subcategories:</span> {names.subcategories.join(", ")}
            </p>
          )}
          {names.projects.length > 0 && (
            <p>
              <span className="text-muted-foreground">Projects:</span> {names.projects.join(", ")}
            </p>
          )}
        </div>
      )}

      <div className="-mx-(--card-spacing) sm:mx-0 sm:overflow-hidden sm:rounded-xl sm:border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Row</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Notes</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, PREVIEW_LIMIT).map((r) => {
              const path = r.categoryPath.child
                ? `${r.categoryPath.parent} › ${r.categoryPath.child}`
                : r.categoryPath.parent;
              const isNew = newKeys.has(matchKey(r.categoryPath.parent)) || newKeys.has(matchKey(path));
              const dup = existing.has(r.rowNumber);
              return (
                <TableRow key={r.rowNumber} className={cn(dup && "text-muted-foreground")}>
                  <TableCell className="font-numbers text-muted-foreground">{r.rowNumber}</TableCell>
                  <TableCell className="font-numbers">{r.date}</TableCell>
                  <TableCell className={cn(isNew && "font-medium")}>
                    {path}
                    {isNew && (
                      <Badge variant="secondary" className="ml-2">
                        new
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{r.notes}</TableCell>
                  <TableCell
                    className={cn(
                      "font-numbers text-right",
                      !dup && (r.type === "income" ? "text-positive" : "text-destructive"),
                    )}
                  >
                    {r.type === "income" ? "+" : "−"}
                    {formatMinor(r.amountMinor, r.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={dup ? "outline" : "default"}>{dup ? "Already imported" : "New"}</Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rows.length > PREVIEW_LIMIT && (
        <p className="text-sm text-muted-foreground">and {plural(rows.length - PREVIEW_LIMIT, "more row")}</p>
      )}

      {errorCount > 0 && (
        <Field orientation="horizontal">
          <Checkbox
            id="skip-invalid"
            checked={props.skipInvalid}
            onCheckedChange={(checked) => props.onSkipInvalid(checked === true)}
          />
          <FieldLabel htmlFor="skip-invalid">Skip invalid rows</FieldLabel>
        </Field>
      )}

      {committing ? (
        <ProgressBar label={committing.label} done={committing.done} total={committing.total} />
      ) : (
        <div>
          <Button onClick={() => props.onConfirm(includePayroll)} disabled={blocked || rows.length === 0}>
            Import {plural(fresh, "entry", "entries")}
          </Button>
        </div>
      )}
    </Section>
  );
}

function ImportHistory() {
  const { data: batches = [] } = useImportBatches();
  const undo = useUndoBatch();
  const [confirming, setConfirming] = useState<{
    id: string;
    entryCount: number;
    editedCount: number;
    reconciledCount: number;
    payrollCount?: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function askUndo(id: string) {
    setError(null);
    try {
      setConfirming({ id, ...(await undoPreview(id)) });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (batches.length === 0) return null;
  return (
    <Section
      title="Import history"
      icon={<IconHistory aria-hidden size={20} className="text-muted-foreground" />}
    >
      <ul className="flex flex-col divide-y rounded-xl border">
        {batches.map((b) => (
          <li key={b.id} className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate font-medium">{b.fileName}</p>
              <p className="text-sm text-muted-foreground">
                {new Date(b.createdAt).toLocaleString()} ·{" "}
                <span className="font-numbers">{plural(b.entryCount, "entry", "entries")}</span>
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => askUndo(b.id)} disabled={undo.isPending}>
              Undo
            </Button>
          </li>
        ))}
      </ul>
      {error && !confirming && <p className="text-sm text-destructive">{error}</p>}

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Undo import</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes {plural(confirming?.entryCount ?? 0, "entry", "entries")} from this import.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirming &&
            (confirming.editedCount > 0 ||
              confirming.reconciledCount > 0 ||
              !!confirming.payrollCount ||
              error) && (
              <div className="flex flex-col gap-1 text-sm text-destructive">
                {confirming.editedCount > 0 && (
                  <p>{plural(confirming.editedCount, "entry", "entries")} edited since import</p>
                )}
                {confirming.reconciledCount > 0 && (
                  <p>
                    {plural(confirming.reconciledCount, "entry", "entries")} on or before a reconciliation
                  </p>
                )}
                {!!confirming.payrollCount && <p>Undo the payroll postings linked to this batch first.</p>}
                {error && <p>{error}</p>}
              </div>
            )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                if (!confirming) return;
                setError(null);
                undo.mutate(confirming.id, {
                  onSuccess: () => setConfirming(null),
                  onError: (err) => setError(errorMessage(err)),
                });
              }}
              disabled={undo.isPending || !!confirming?.payrollCount}
            >
              Undo import
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
