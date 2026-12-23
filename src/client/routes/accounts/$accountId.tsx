import { CURRENCIES, CURRENCY_CODES, type CurrencyCode, minorToDecimalString } from "@shared/money";
import type { Account, HistoryRow, ReconcileConflict, Reconciliation } from "@shared/schemas/account";
import { IconArrowLeft, IconChecks, IconPencil, IconTrash } from "@tabler/icons-react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { EmptyState } from "@/components/EmptyState";
import { FormSheet } from "@/components/FormSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DisplayMoney, Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Page } from "@/components/ui/page";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { openEdit } from "../../drawer/store";
import {
  parseSignedAmount,
  useAccount,
  useAccountHistory,
  useAccounts,
  useBalanceAt,
  useBookReconciliation,
  useDeleteAccount,
  useDeleteReconciliation,
  useReconciliations,
  useUpdateAccount,
} from "../../features/accounts/api";
import { ApiError, errorMessage } from "../../lib/api";
import { formatIsoDate, todayIn } from "../../lib/date";

export const Route = createFileRoute("/accounts/$accountId")({
  component: AccountScreen,
});

function formatDay(date: string, withYear = false): string {
  return formatIsoDate(date, { day: "numeric", month: "short", year: withYear ? "numeric" : undefined });
}

function AccountScreen() {
  const { accountId } = Route.useParams();
  const { data: account, isPending, isError } = useAccount(accountId);
  const [sheet, setSheet] = useState<"reconcile" | "edit" | null>(null);

  if (isPending) {
    return (
      <Page title="Account">
        <Skeleton className="mb-6 h-36 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </Page>
    );
  }
  if (isError || !account) {
    return (
      <Page title="Account">
        <EmptyState
          title="This account doesn't exist"
          action={
            <Button variant="outline" asChild>
              <Link to="/accounts">Back to accounts</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page
      title={
        <span className="flex items-center gap-3">
          {account.name}
          {account.archivedAt && <Badge variant="secondary">Archived</Badge>}
        </span>
      }
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={() => setSheet("edit")}>
            <IconPencil data-icon="inline-start" />
            Edit
          </Button>
          <Button size="sm" onClick={() => setSheet("reconcile")}>
            <IconChecks data-icon="inline-start" />
            Reconcile
          </Button>
        </>
      }
    >
      <Button variant="link" size="sm" className="-mt-2 mb-3 h-auto px-0 text-muted-foreground" asChild>
        <Link to="/accounts">
          <IconArrowLeft data-icon="inline-start" />
          All accounts
        </Link>
      </Button>

      <Card className="mb-6 bg-gradient-to-br from-primary/10 via-card to-card">
        <CardContent className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">Balance</p>
          <DisplayMoney
            minor={account.balanceMinor}
            currency={account.currency}
            className="text-4xl font-semibold tracking-tight md:text-5xl"
          />
          {account.changedSinceReconcile && (
            <p className="mt-1 text-sm text-muted-foreground">
              Changed by{" "}
              <DisplayMoney
                minor={account.changedSinceReconcile.deltaMinor}
                currency={account.currency}
                signed
              />{" "}
              since {formatDay(account.changedSinceReconcile.date)}
            </p>
          )}
        </CardContent>
      </Card>

      <History account={account} />
      <Reconciliations account={account} />

      <ReconcileSheet account={account} open={sheet === "reconcile"} onClose={() => setSheet(null)} />
      {sheet === "edit" && <EditSheet account={account} onClose={() => setSheet(null)} />}
    </Page>
  );
}

function History({ account }: { account: Account }) {
  const history = useAccountHistory(account.id);
  const { data: accounts } = useAccounts();
  const nameOf = (id: string | null) => accounts?.find((a) => a.id === id)?.name ?? "another account";
  const rows = history.data?.pages.flatMap((p) => p.rows) ?? [];

  return (
    <section className="mb-6">
      <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">History</h2>
      {history.isPending && <Skeleton className="h-48 rounded-2xl" />}
      {!history.isPending && rows.length === 0 && <EmptyState title="No entries yet" />}
      {rows.length > 0 && (
        <Card className="gap-0 py-1">
          <ul className="divide-y">
            {rows.map((row) => (
              <HistoryItem key={row.id} row={row} currency={account.currency} label={labelFor(row, nameOf)} />
            ))}
          </ul>
        </Card>
      )}
      {history.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            disabled={history.isFetchingNextPage}
            onClick={() => history.fetchNextPage()}
          >
            {history.isFetchingNextPage ? "Loading…" : "Show older"}
          </Button>
        </div>
      )}
    </section>
  );
}

function labelFor(row: HistoryRow, nameOf: (id: string | null) => string): string {
  if (row.kind === "adjustment") return "Balance adjustment";
  if (row.kind === "transfer") {
    const other = nameOf(row.counterpartAccountId);
    return row.deltaMinor < 0 ? `Transfer to ${other}` : `Transfer from ${other}`;
  }
  if (row.vendor) return row.notes && row.notes !== row.vendor ? `${row.vendor} · ${row.notes}` : row.vendor;
  return row.notes ?? (row.kind === "income" ? "Income" : "Expense");
}

function HistoryItem({ row, currency, label }: { row: HistoryRow; currency: CurrencyCode; label: string }) {
  const marked = row.kind === "transfer" || row.kind === "adjustment";
  const content = (
    <>
      <span className="w-14 shrink-0 text-sm text-muted-foreground">{formatDay(row.date)}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
        {marked && (
          <Badge variant="outline" className="shrink-0">
            {row.kind === "transfer" ? "Transfer" : "Adjustment"}
          </Badge>
        )}
        <span className="truncate">{label}</span>
      </span>
      <span className="flex flex-col items-end">
        <DisplayMoney minor={row.deltaMinor} currency={currency} signed className="font-medium" />
        <DisplayMoney
          minor={row.balanceMinor}
          currency={currency}
          className="text-xs text-muted-foreground"
        />
      </span>
    </>
  );
  const rowClass = "flex w-full items-center gap-3 px-4 py-3";
  if (row.kind === "adjustment") {
    return (
      <li className={rowClass} title="Adjustments change only through their reconciliation">
        {content}
      </li>
    );
  }
  const kind = row.kind;
  return (
    <li>
      <button
        type="button"
        className={`${rowClass} outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted/60`}
        onClick={() => openEdit(row.id, kind)}
      >
        {content}
      </button>
    </li>
  );
}

function Reconciliations({ account }: { account: Account }) {
  const { data } = useReconciliations(account.id);
  const remove = useDeleteReconciliation();
  if (!data || data.length === 0) return null;

  function onDelete(rec: Reconciliation) {
    remove.mutate(rec.id, {
      onSuccess: () =>
        toast(rec.adjustmentEntryId ? "Reconciliation and its adjustment deleted" : "Reconciliation deleted"),
      onError: (err) => toast(errorMessage(err)),
    });
  }

  return (
    <section className="mb-6">
      <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">Reconciliations</h2>
      <Card className="gap-0 py-1">
        <ul className="divide-y">
          {data.map((rec) => (
            <li key={rec.id} className="flex items-center gap-3 py-2 pr-2 pl-4">
              <span className="w-24 shrink-0 text-sm text-muted-foreground">{formatDay(rec.date, true)}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
                <span className="flex-1">
                  Bank <Money minor={rec.bankBalanceMinor} currency={account.currency} />
                </span>
                <span className="text-sm text-muted-foreground">
                  {rec.adjustmentMinor === null ? (
                    <Badge variant="secondary">No gap</Badge>
                  ) : (
                    <>
                      Adjusted <Money minor={rec.adjustmentMinor} currency={account.currency} signed />
                    </>
                  )}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive"
                disabled={remove.isPending}
                aria-label={`Delete reconciliation of ${formatDay(rec.date, true)}`}
                title="Delete"
                onClick={() => onDelete(rec)}
              >
                <IconTrash />
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function ReconcileSheet({
  account,
  open,
  onClose,
}: {
  account: Account;
  open: boolean;
  onClose: () => void;
}) {
  const [date, setDate] = useState(() => todayIn(undefined));
  const [bank, setBank] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const balance = useBalanceAt(account.id, date, open);
  const book = useBookReconciliation(account.id);

  const parsed = bank.trim() === "" ? null : parseSignedAmount(bank, account.currency);
  const bankMinor = parsed?.ok ? parsed.minor : null;
  const computed = balance.data?.balanceMinor;
  const gap = bankMinor !== null && computed !== undefined ? bankMinor - computed : null;

  function close() {
    setBank("");
    setNotice(null);
    book.reset();
    onClose();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (bankMinor === null || computed === undefined) return;
    setNotice(null);
    book.mutate(
      { id: uuidv7(), date, bankBalanceMinor: bankMinor, shownComputedMinor: computed },
      {
        onSuccess: (rec) => {
          toast(rec.adjustmentEntryId ? "Adjustment booked" : "Reconciled — no gap");
          close();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 409) {
            const body = err.body as ReconcileConflict;
            const newGap = bankMinor - body.computedMinor;
            setNotice(
              `The balance changed since you checked it. It is now ${minorToDecimalString(body.computedMinor, account.currency)}, so the gap is ${minorToDecimalString(newGap, account.currency)}.`,
            );
            balance.refetch();
          } else setNotice(errorMessage(err));
        },
      },
    );
  }

  return (
    <FormSheet
      open={open}
      onClose={close}
      title={`Reconcile ${account.name}`}
      footer={
        <div className="flex flex-col gap-2">
          <Button type="submit" form="reconcile" className="w-full" disabled={gap === null || book.isPending}>
            {book.isPending ? "Saving…" : gap === 0 ? "Save reconciliation" : "Book adjustment"}
          </Button>
          <Button variant="ghost" className="w-full" onClick={close}>
            I'll add the missing entries
          </Button>
        </div>
      }
    >
      <form id="reconcile" onSubmit={onSubmit}>
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel htmlFor="reconcile-date">Date</FieldLabel>
            <Input
              id="reconcile-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field data-invalid={parsed !== null && !parsed.ok}>
            <FieldLabel htmlFor="reconcile-bank">Bank balance ({account.currency})</FieldLabel>
            <Input
              id="reconcile-bank"
              className="h-14 font-numbers text-2xl md:h-14 md:text-2xl"
              autoComplete="off"
              value={bank}
              onChange={(e) => setBank(e.target.value)}
              aria-invalid={parsed !== null && !parsed.ok}
            />
          </Field>
          <dl className="grid grid-cols-2 items-center gap-y-3 rounded-2xl bg-muted/50 p-4">
            <dt className="text-sm text-muted-foreground">Computed</dt>
            <dd className="text-right">
              {computed === undefined ? (
                <span className="text-muted-foreground">…</span>
              ) : (
                <Money minor={computed} currency={account.currency} />
              )}
            </dd>
            <Separator className="col-span-2" />
            <dt className="text-sm text-muted-foreground">Gap</dt>
            <dd className="text-right text-2xl font-semibold" data-testid="reconcile-gap">
              {gap === null ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <Money minor={gap} currency={account.currency} signed />
              )}
            </dd>
          </dl>
          {gap !== null && gap !== 0 && (
            <FieldDescription>
              Booking adds a balance adjustment to this account only. It never counts in income, expenses or
              statistics.
            </FieldDescription>
          )}
          <FieldError>{notice}</FieldError>
        </FieldGroup>
      </form>
    </FormSheet>
  );
}

function EditSheet({ account, onClose }: { account: Account; onClose: () => void }) {
  const update = useUpdateAccount(account.id);
  const remove = useDeleteAccount(account.id);
  const navigate = useNavigate();
  const [name, setName] = useState(account.name);
  const [currency, setCurrency] = useState<CurrencyCode>(account.currency);
  const [opening, setOpening] = useState(minorToDecimalString(account.openingMinor, account.currency));
  const [error, setError] = useState<string | null>(null);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseSignedAmount(opening, currency);
    if (!parsed.ok) {
      setError(
        `Enter the opening balance as a number, like ${CURRENCIES[currency].exponent ? "1250.00" : "1250"}.`,
      );
      return;
    }
    setError(null);
    update.mutate(
      {
        version: account.version,
        name: name.trim(),
        openingMinor: parsed.minor,
        ...(currency !== account.currency ? { currency } : {}),
      },
      {
        onSuccess: () => {
          toast("Account saved");
          onClose();
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  }

  function onDelete() {
    remove.mutate(account.version, {
      onSuccess: () => {
        toast(`${account.name} deleted`);
        onClose();
        navigate({ to: "/accounts" });
      },
      onError: (err) => setError(errorMessage(err)),
    });
  }

  return (
    <FormSheet
      open
      onClose={onClose}
      title="Edit account"
      footer={
        <Button type="submit" form="edit-account" className="w-full" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      }
    >
      <form id="edit-account" onSubmit={onSubmit}>
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel htmlFor="edit-name">Account name</FieldLabel>
            <Input
              id="edit-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field data-disabled={account.hasEntries || undefined}>
            <FieldLabel htmlFor="edit-currency">Currency</FieldLabel>
            <NativeSelect
              id="edit-currency"
              value={currency}
              disabled={account.hasEntries}
              aria-describedby={account.hasEntries ? "edit-currency-locked" : undefined}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
            >
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code} · {CURRENCIES[code].name}
                </option>
              ))}
            </NativeSelect>
            {account.hasEntries && (
              <FieldDescription id="edit-currency-locked">
                The currency is locked because entries already use this account.
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="edit-opening">Opening balance</FieldLabel>
            <Input
              id="edit-opening"
              className="font-numbers"
              autoComplete="off"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </Field>
          <FieldError>{error}</FieldError>
        </FieldGroup>
        {!account.hasEntries && (
          <div className="mt-8 flex flex-col items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
            <p className="text-sm text-muted-foreground">
              This account has no entries yet, so it can be deleted.
            </p>
            <Button type="button" variant="destructive" disabled={remove.isPending} onClick={onDelete}>
              <IconTrash data-icon="inline-start" />
              Delete account
            </Button>
          </div>
        )}
      </form>
    </FormSheet>
  );
}
