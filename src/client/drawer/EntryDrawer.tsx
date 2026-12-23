import { type CurrencyCode, minorToDecimalString, parseAmount } from "@shared/money";
import { CONFLICT_MESSAGE, type Entry, NOTES_MAX, type ValidationIssue } from "@shared/schemas/entry";
import { IconAlertCircle, IconChevronDown, IconInfoCircle, IconWifiOff } from "@tabler/icons-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { FormSheet } from "@/components/FormSheet";
import { Button } from "@/components/ui/button";
import { FieldError, FieldGroup, FieldLabel, Field as UiField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useCreateEntry, useDeleteEntry, useEntry, useUpdateEntry } from "../features/entries/api";
import { useProjects } from "../features/projects/api";
import { ApiError, errorMessage } from "../lib/api";
import { useOnline } from "../lib/online";
import { AmountField } from "./AmountField";
import { CategoryPicker } from "./CategoryPicker";
import {
  type EntryForm,
  errorsFromIssues,
  type FieldErrors,
  formFromEntry,
  needsAccountAmount,
  needsToAmount,
  rebaseForm,
  toEntryCreate,
  toEntryPatch,
} from "./form";
import { closeDrawer, type DrawerState, type EntryKind, useDrawer } from "./store";
import { TypeSwitch } from "./TypeSwitch";
import { draftKey, useDrawerDraft } from "./useDrawerDraft";
import { type Prefill, useConvertedPrefill, useDrawerDefaults } from "./useEntryDefaults";
import { VendorField } from "./VendorField";

const KIND_LABEL: Record<EntryKind, string> = { expense: "expense", income: "income", transfer: "transfer" };

export const OFFLINE_MESSAGE = "You're offline — this entry can't be saved yet";
export const NETWORK_MESSAGE = "Couldn't reach the server";
export const NO_RATE_MESSAGE =
  "No rate available — enter what your bank charged; it'll be valued when a rate is published";

type SaveProblem = { type: "network" } | { type: "conflict" } | { type: "other"; message: string } | null;

/** The one drawer for adding and editing expenses, income and transfers. Mounted by the shell's DrawerHost. */
export function EntryDrawer() {
  const drawer = useDrawer();
  if (!drawer.open) return null;
  return (
    <OpenEntryDrawer
      key={drawer.mode === "edit" ? `edit:${drawer.entryId}` : `create:${drawer.categoryId ?? ""}`}
      drawer={drawer}
    />
  );
}

function OpenEntryDrawer({ drawer }: { drawer: Extract<DrawerState, { open: true }> }) {
  const editing = drawer.mode === "edit";
  const categoryId = drawer.mode === "create" ? drawer.categoryId : undefined;
  const defaults = useDrawerDefaults();
  const entryQuery = useEntry(editing ? drawer.entryId : undefined);
  const draft = useDrawerDraft(
    defaults.meId ? draftKey(defaults.meId, drawer.mode, drawer.entryId, categoryId) : null,
  );

  const [form, setForm] = useState<EntryForm | null>(null);
  const [dirty, setDirty] = useState(false);
  /** The entry as the form was loaded from it: what tells the partner's own edits apart after a conflict. */
  const [baseline, setBaseline] = useState<EntryForm | null>(null);

  // Start the form once its inputs are known: a saved draft wins over defaults or the loaded entry.
  const entry = entryQuery.data;
  const canStart = defaults.ready && (!editing || (entry !== undefined && entry.kind !== "adjustment"));
  useEffect(() => {
    if (form || !canStart) return;
    if (editing && entry) setBaseline(formFromEntry(entry));
    const restored = draft.load();
    if (restored) {
      setForm(restored);
      setDirty(true);
    } else {
      setForm(
        editing && entry
          ? formFromEntry(entry)
          : { ...defaults.newForm(drawer.kind), categoryId: categoryId ?? "" },
      );
    }
  }, [form, canStart, draft, editing, entry, defaults, drawer.kind, categoryId]);

  useEffect(() => {
    if (form && dirty) draft.save(form);
  }, [form, dirty, draft]);

  const cancel = () => {
    draft.clear();
    closeDrawer();
  };

  const kind = form?.kind ?? (entry && entry.kind !== "adjustment" ? entry.kind : drawer.kind);
  const title = `${editing ? "Edit" : "New"} ${KIND_LABEL[kind]}`;

  let body: ReactNode;
  if (editing && entry?.kind === "adjustment") {
    body = (
      <div className="flex items-start gap-3 rounded-2xl bg-muted p-4 text-sm text-muted-foreground">
        <IconInfoCircle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p>Adjustments are changed from the account's reconciliation.</p>
      </div>
    );
  } else if (editing && entryQuery.isError) {
    body = (
      <div className="flex items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-sm text-destructive">
        <IconAlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p>Couldn't load this entry.</p>
      </div>
    );
  } else if (!form) {
    body = (
      <div className="flex flex-col gap-5">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-10 w-full rounded-4xl" />
        <Skeleton className="h-20 w-full rounded-3xl" />
        <Skeleton className="h-11 w-full rounded-4xl" />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-11 w-24 rounded-full" />
          <Skeleton className="h-11 w-28 rounded-full" />
          <Skeleton className="h-11 w-20 rounded-full" />
        </div>
      </div>
    );
  }

  if (body || !form) {
    return (
      <FormSheet open onClose={cancel} title={editing && entry?.kind === "adjustment" ? "Adjustment" : title}>
        {body}
      </FormSheet>
    );
  }

  return (
    <EntryFormSheet
      title={title}
      form={form}
      entry={editing ? entry : undefined}
      defaults={defaults}
      onChange={(next) => {
        setForm(next);
        setDirty(true);
      }}
      onPrefill={setForm}
      onReload={async () => {
        const fresh = (await entryQuery.refetch()).data;
        if (!fresh || fresh.kind === "adjustment") return;
        setForm((current) => (current && baseline ? rebaseForm(current, baseline, fresh) : current));
        setBaseline(formFromEntry(fresh));
        setDirty(true);
      }}
      onSaved={() => {
        draft.clear();
        closeDrawer();
        toast("Saved");
      }}
      onDeleted={() => {
        draft.clear();
        closeDrawer();
      }}
      onCancel={cancel}
    />
  );
}

type FormSheetProps = {
  title: string;
  form: EntryForm;
  entry: Entry | undefined;
  defaults: ReturnType<typeof useDrawerDefaults>;
  onChange: (form: EntryForm) => void;
  /** Rate prefills change the form without making it a draft worth keeping. */
  onPrefill: (form: EntryForm) => void;
  /** Loads the entry as it now is and rebases the form on it, keeping the partner's own edits. */
  onReload: () => Promise<void>;
  onSaved: () => void;
  onDeleted: () => void;
  onCancel: () => void;
};

function parsedMinor(input: string, currency: CurrencyCode | undefined): number | null {
  if (!currency) return null;
  const result = parseAmount(input, currency);
  return result.ok && result.minor > 0 ? result.minor : null;
}

/** Writes a rate-based prefill and reports when the field is still waiting for its current value. */
function usePrefillField(
  prefill: Prefill,
  applies: boolean,
  touched: boolean,
  current: string,
  currency: CurrencyCode | undefined,
  write: (value: string) => void,
) {
  const next =
    !applies || touched || !currency
      ? null
      : prefill.state === "ok"
        ? minorToDecimalString(prefill.minor, currency)
        : prefill.state === "unavailable" || prefill.state === "idle"
          ? ""
          : null;
  useEffect(() => {
    if (next !== null && next !== current) write(next);
  }, [next, current, write]);
  return applies && !touched && (prefill.state === "loading" || (next !== null && next !== current));
}

function EntryFormSheet({
  title,
  form,
  entry,
  defaults,
  onChange,
  onPrefill,
  onReload,
  onSaved,
  onDeleted,
  onCancel,
}: FormSheetProps) {
  const formId = useId();
  const online = useOnline();
  const create = useCreateEntry();
  const update = useUpdateEntry();
  const remove = useDeleteEntry();
  const projects = useProjects();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<SaveProblem>(null);

  const editing = entry !== undefined;
  const { currencyOf, accounts, activeAccounts } = defaults;
  const accountCurrency = currencyOf(form.accountId);
  const toCurrency = currencyOf(form.toAccountId);
  const accountName = accounts.find((a) => a.id === form.accountId)?.name ?? "account";
  const toAccountName = accounts.find((a) => a.id === form.toAccountId)?.name ?? "account";
  const showAccountAmount = needsAccountAmount(form, currencyOf);
  const showToAmount = needsToAmount(form, currencyOf);
  const pending = create.isPending || update.isPending;

  const accountPrefill = useConvertedPrefill({
    amountMinor: parsedMinor(form.amount, form.currency),
    from: form.kind === "transfer" ? undefined : form.currency,
    to: accountCurrency,
    date: form.date,
    today: defaults.today,
  });
  const toPrefill = useConvertedPrefill({
    amountMinor: parsedMinor(form.amount, accountCurrency),
    from: form.kind === "transfer" ? accountCurrency : undefined,
    to: toCurrency,
    date: form.date,
    today: defaults.today,
  });

  const accountPrefillPending = usePrefillField(
    accountPrefill,
    showAccountAmount,
    form.accountAmountTouched,
    form.accountAmount,
    accountCurrency,
    (accountAmount) => onPrefill({ ...form, accountAmount }),
  );
  const toPrefillPending = usePrefillField(
    toPrefill,
    showToAmount,
    form.toAmountTouched,
    form.toAmount,
    toCurrency,
    (toAmount) => onPrefill({ ...form, toAmount }),
  );
  const prefillPending = accountPrefillPending || toPrefillPending;
  const canSave = online && !pending && !prefillPending;

  const set = (patch: Partial<EntryForm>) => {
    onChange({ ...form, ...patch });
    for (const key of Object.keys(patch))
      if (errors[fieldKey(key)]) setErrors((e) => ({ ...e, [fieldKey(key)]: undefined }));
  };

  const setKind = (kind: EntryKind) => {
    const previousDefault = defaults.accountFor(form.kind)?.id;
    const nextAccount = form.accountId === previousDefault ? defaults.accountFor(kind) : undefined;
    const accountId = nextAccount?.id ?? form.accountId;
    const toAccountId =
      kind === "transfer" && (!form.toAccountId || form.toAccountId === accountId)
        ? (activeAccounts.find((a) => a.id !== accountId)?.id ?? "")
        : form.toAccountId;
    set({ kind, categoryId: "", ...accountChange(accountId), toAccountId });
  };

  /** A new account brings its currency along when the amount was in the old account's currency. */
  const accountChange = (accountId: string): Partial<EntryForm> => {
    const oldCurrency = currencyOf(form.accountId);
    const newCurrency = currencyOf(accountId);
    const patch: Partial<EntryForm> = { accountId };
    if (newCurrency && form.currency === oldCurrency) patch.currency = newCurrency;
    if (newCurrency !== oldCurrency) {
      patch.accountAmountTouched = false;
      patch.toAmountTouched = false;
    }
    return patch;
  };

  const buildRequest = (): { run: () => Promise<unknown> } | { errors: FieldErrors } => {
    if (editing) {
      const patch = toEntryPatch(form, currencyOf);
      return patch.ok ? { run: () => update.mutateAsync({ id: form.id, patch: patch.value }) } : patch;
    }
    const input = toEntryCreate(form, currencyOf);
    return input.ok ? { run: () => create.mutateAsync(input.value) } : input;
  };

  /** Saves the form. A retry skips the offline check: it is the partner's explicit "try the network again". */
  const submit = async (retry = false) => {
    if (pending || prefillPending || (!online && !retry)) return;
    const request = buildRequest();
    if ("errors" in request) {
      setErrors(request.errors);
      return;
    }
    setErrors({});
    setProblem(null);
    try {
      await request.run();
      onSaved();
    } catch (err) {
      if (err instanceof TypeError) setProblem({ type: "network" });
      else if (err instanceof ApiError && err.status === 409) setProblem({ type: "conflict" });
      else if (err instanceof ApiError && err.status === 422) {
        const issues = (err.body as { issues?: ValidationIssue[] } | null)?.issues ?? [];
        const mapped = errorsFromIssues(issues);
        setErrors(mapped);
        if (mapped.form) setProblem({ type: "other", message: mapped.form });
      } else setProblem({ type: "other", message: errorMessage(err, "Couldn't save — try again") });
    }
  };

  const reload = async () => {
    await onReload();
    setProblem(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLTextAreaElement) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        void submit();
      }
      return;
    }
    const textual =
      (target instanceof HTMLInputElement && target.type !== "radio" && target.type !== "checkbox") ||
      target instanceof HTMLSelectElement;
    if (textual) {
      event.preventDefault();
      void submit();
    }
  };

  const accountOptions = (selected: string) => {
    const list = activeAccounts.some((a) => a.id === selected)
      ? activeAccounts
      : [...activeAccounts, ...accounts.filter((a) => a.id === selected)];
    return list.map((a) => (
      <option key={a.id} value={a.id}>
        {a.name} ({a.currency})
      </option>
    ));
  };

  const activeProjects = (projects.data ?? []).filter((p) => !p.archived || p.id === form.projectId);

  const footer = (
    <div className="flex w-full flex-col gap-2">
      {!online && (
        <Notice icon={<IconWifiOff className="size-4 shrink-0" aria-hidden="true" />}>
          {OFFLINE_MESSAGE}
        </Notice>
      )}
      {online && prefillPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Getting the exchange rate. You can enter the converted amount manually.
        </p>
      )}
      {problem?.type === "network" && (
        <Notice
          action={
            <Button variant="outline" size="sm" onClick={() => void submit(true)} disabled={pending}>
              Retry
            </Button>
          }
        >
          {NETWORK_MESSAGE}
        </Notice>
      )}
      {problem?.type === "conflict" && (
        <Notice
          action={
            editing && (
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                Reload
              </Button>
            )
          }
        >
          {CONFLICT_MESSAGE}
        </Notice>
      )}
      {problem?.type === "other" && <Notice>{problem.message}</Notice>}
      <div className="flex items-center gap-2">
        {editing && entry && (
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              remove.mutate(entry);
              onDeleted();
            }}
          >
            Delete
          </Button>
        )}
        <Button type="submit" form={formId} size="lg" className="flex-1 text-base" disabled={!canSave}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );

  return (
    <FormSheet open onClose={onCancel} title={title} footer={footer}>
      <form
        id={formId}
        noValidate
        onKeyDown={onKeyDown}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FieldGroup className="gap-6">
          {!editing && <TypeSwitch value={form.kind} onChange={setKind} />}

          <AmountField
            label="Amount"
            large
            autoFocus
            value={form.amount}
            onChange={(amount) => set({ amount })}
            error={errors.amountMinor}
            currency={form.kind === "transfer" ? (accountCurrency ?? form.currency) : form.currency}
            onCurrencyChange={form.kind === "transfer" ? undefined : (currency) => set({ currency })}
          />

          <Field label={form.kind === "transfer" ? "From" : "Account"} error={errors.accountId}>
            {(id, describedBy) => (
              <NativeSelect
                id={id}
                aria-describedby={describedBy}
                aria-invalid={errors.accountId ? true : undefined}
                value={form.accountId}
                onChange={(e) => set(accountChange(e.target.value))}
              >
                {form.accountId === "" && <option value="">Choose an account</option>}
                {accountOptions(form.accountId)}
              </NativeSelect>
            )}
          </Field>

          {showAccountAmount && accountCurrency && (
            <AmountField
              label={`Amount on ${accountName} (${accountCurrency})`}
              value={form.accountAmount}
              onChange={(accountAmount) => set({ accountAmount, accountAmountTouched: true })}
              error={errors.accountAmountMinor}
              currency={accountCurrency}
              hint={accountPrefill.state === "unavailable" ? NO_RATE_MESSAGE : undefined}
            />
          )}

          {form.kind === "transfer" && (
            <Field label="To" error={errors.toAccountId}>
              {(id, describedBy) => (
                <NativeSelect
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={errors.toAccountId ? true : undefined}
                  value={form.toAccountId}
                  onChange={(e) => {
                    const changed = currencyOf(e.target.value) !== toCurrency;
                    set({ toAccountId: e.target.value, ...(changed ? { toAmountTouched: false } : {}) });
                  }}
                >
                  {form.toAccountId === "" && <option value="">Choose an account</option>}
                  {accountOptions(form.toAccountId)}
                </NativeSelect>
              )}
            </Field>
          )}

          {showToAmount && toCurrency && (
            <AmountField
              label={`Arrived in ${toAccountName} (${toCurrency})`}
              value={form.toAmount}
              onChange={(toAmount) => set({ toAmount, toAmountTouched: true })}
              error={errors.toAmountMinor}
              currency={toCurrency}
              hint={toPrefill.state === "unavailable" ? NO_RATE_MESSAGE : undefined}
            />
          )}

          {form.kind !== "transfer" && (
            <CategoryPicker
              type={form.kind}
              value={form.categoryId}
              onChange={(categoryId) => set({ categoryId })}
              topIds={defaults.topCategories[form.kind]}
              error={errors.categoryId}
            />
          )}

          <Field label="Date" error={errors.date}>
            {(id, describedBy) => (
              <Input
                id={id}
                type="date"
                aria-describedby={describedBy}
                aria-invalid={errors.date ? true : undefined}
                value={form.date}
                onChange={(e) => set({ date: e.target.value })}
              />
            )}
          </Field>

          {form.kind !== "transfer" && defaults.partners.length > 0 && (
            <Field label="Partner" error={errors.userId}>
              {(id, describedBy) => (
                <NativeSelect
                  id={id}
                  aria-describedby={describedBy}
                  value={form.userId}
                  onChange={(e) => set({ userId: e.target.value })}
                >
                  {defaults.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id === defaults.meId ? `${p.name} (me)` : p.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          )}

          {form.kind === "expense" && (
            <Field label="Vendor" error={errors.vendor}>
              {(id, describedBy) => (
                <VendorField
                  id={id}
                  describedBy={describedBy}
                  value={form.vendor}
                  onChange={(vendor) => set({ vendor })}
                />
              )}
            </Field>
          )}

          {form.kind === "transfer" ? (
            <NotesField value={form.notes} onChange={(notes) => set({ notes })} error={errors.notes} />
          ) : (
            <details open={Boolean(form.projectId || form.notes) || undefined} className="group">
              <summary className="-ml-3 flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-4xl px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                More
                <IconChevronDown
                  className="size-4 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="flex flex-col gap-6 pt-3">
                <Field label="Project" error={errors.projectId}>
                  {(id, describedBy) => (
                    <NativeSelect
                      id={id}
                      aria-describedby={describedBy}
                      value={form.projectId}
                      onChange={(e) => set({ projectId: e.target.value })}
                    >
                      <option value="">No project</option>
                      {activeProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <NotesField value={form.notes} onChange={(notes) => set({ notes })} error={errors.notes} />
              </div>
            </details>
          )}
        </FieldGroup>
      </form>
    </FormSheet>
  );
}

/** Form keys that differ from the API's issue paths. */
function fieldKey(key: string): string {
  const map: Record<string, string> = {
    amount: "amountMinor",
    accountAmount: "accountAmountMinor",
    toAmount: "toAmountMinor",
  };
  return map[key] ?? key;
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <UiField data-invalid={error ? true : undefined} className="gap-2">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id, error ? errorId : undefined)}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </UiField>
  );
}

/** A save problem or offline notice above the Save button, with an optional action. */
function Notice({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-destructive/10 px-3 py-2 text-destructive">
      {icon ?? <IconAlertCircle className="size-4 shrink-0" aria-hidden="true" />}
      <p className="flex-1 text-sm">{children}</p>
      {action}
    </div>
  );
}

function NotesField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field label="Notes" error={error}>
      {(id, describedBy) => (
        <Textarea
          id={id}
          aria-describedby={describedBy}
          maxLength={NOTES_MAX}
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="resize-y"
        />
      )}
    </Field>
  );
}
