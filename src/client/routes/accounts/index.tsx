import { CURRENCIES, CURRENCY_CODES, type CurrencyCode } from "@shared/money";
import type { Account } from "@shared/schemas/account";
import { IconArchive, IconArrowBackUp, IconChevronRight, IconPlus, IconWallet } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DisplayMoney, Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Page } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  parseSignedAmount,
  useAccounts,
  useCreateAccount,
  useUpdateAccount,
} from "../../features/accounts/api";
import { errorMessage } from "../../lib/api";

export const Route = createFileRoute("/accounts/")({
  component: AccountsScreen,
});

function AccountsScreen() {
  const { data: accounts, isPending, isError } = useAccounts();
  const [adding, setAdding] = useState(false);
  const active = accounts?.filter((a) => a.archivedAt === null) ?? [];
  const archived = accounts?.filter((a) => a.archivedAt !== null) ?? [];

  return (
    <Page
      title="Accounts"
      actions={
        <Button size="sm" onClick={() => setAdding(true)}>
          <IconPlus data-icon="inline-start" />
          Add account
        </Button>
      }
    >
      {isPending && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-24 rounded-2xl" />
        </div>
      )}
      {isError && <p className="text-destructive">Couldn't load the accounts.</p>}
      {accounts && accounts.length === 0 && (
        <EmptyState
          title="No accounts yet"
          action={<Button onClick={() => setAdding(true)}>Add account</Button>}
        />
      )}
      {active.some((a) => !a.kind) && (
        <AccountGroup
          title="Active"
          accounts={active.filter((a) => !a.kind)}
          canArchive={active.length > 1}
        />
      )}
      {active.some((a) => a.kind === "pension") && (
        <AccountGroup
          title="Pension"
          accounts={active.filter((a) => a.kind === "pension")}
          canArchive={active.length > 1}
        />
      )}
      {archived.length > 0 && <AccountGroup title="Archived" accounts={archived} canArchive={false} />}
      <AddAccountSheet open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}

function AccountGroup({
  title,
  accounts,
  canArchive,
}: {
  title: string;
  accounts: Account[];
  canArchive: boolean;
}) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 px-1 text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {accounts.map((account) => (
          <AccountRow key={account.id} account={account} canArchive={canArchive} />
        ))}
      </ul>
    </section>
  );
}

function AccountRow({ account, canArchive }: { account: Account; canArchive: boolean }) {
  const update = useUpdateAccount(account.id);
  const [confirming, setConfirming] = useState(false);
  const isArchived = account.archivedAt !== null;

  function setArchived(archived: boolean) {
    update.mutate(
      { version: account.version, archived },
      {
        onSuccess: () => {
          setConfirming(false);
          toast(archived ? `${account.name} archived` : `${account.name} restored`);
        },
        onError: (err) => toast(errorMessage(err)),
      },
    );
  }

  function onArchiveClick() {
    if (account.balanceMinor !== 0) setConfirming(true);
    else setArchived(true);
  }

  return (
    <li>
      <Card
        size="sm"
        className={cn(
          "flex-row items-center gap-2 px-4 transition-colors hover:bg-muted/40",
          isArchived && "opacity-60",
        )}
      >
        <Link
          to="/accounts/$accountId"
          params={{ accountId: account.id }}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <IconWallet aria-hidden="true" className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{account.name}</span>
              <Badge variant="secondary">{account.currency}</Badge>
            </span>
            <DisplayMoney
              minor={account.balanceMinor}
              currency={account.currency}
              className="truncate text-2xl font-semibold"
            />
          </span>
          <IconChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
        {isArchived ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Restore"
            title="Restore"
            disabled={update.isPending}
            onClick={() => setArchived(false)}
          >
            <IconArrowBackUp />
          </Button>
        ) : (
          canArchive && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Archive"
              title="Archive"
              disabled={update.isPending || confirming}
              onClick={onArchiveClick}
            >
              <IconArchive />
            </Button>
          )
        )}
      </Card>
      <AlertDialog open={confirming} onOpenChange={(open) => !open && setConfirming(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {account.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {account.name} still holds <Money minor={account.balanceMinor} currency={account.currency} />.
              Archive it anyway?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={update.isPending} onClick={() => setArchived(true)}>
              Archive anyway
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function AddAccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateAccount();
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("EUR");
  const [opening, setOpening] = useState("0");
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName("");
    setOpening("0");
    setError(null);
  }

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
    create.mutate(
      { id: uuidv7(), name: name.trim(), currency, openingMinor: parsed.minor },
      {
        onSuccess: (account) => {
          toast(`${account.name} added`);
          reset();
          onClose();
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  }

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="New account"
      footer={
        <Button type="submit" form="add-account" className="w-full" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add account"}
        </Button>
      }
    >
      <form id="add-account" onSubmit={onSubmit}>
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel htmlFor="account-name">Account name</FieldLabel>
            <Input
              id="account-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="account-currency">Currency</FieldLabel>
            <NativeSelect
              id="account-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
            >
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code} · {CURRENCIES[code].name}
                </option>
              ))}
            </NativeSelect>
            <FieldDescription>The currency can't change once the account has entries.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="account-opening">Opening balance</FieldLabel>
            <Input
              id="account-opening"
              className="font-numbers"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </Field>
          <FieldError>{error}</FieldError>
        </FieldGroup>
      </form>
    </FormSheet>
  );
}
