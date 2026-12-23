import { payrollPostingLines } from "@shared/payroll-posting";
import type { Account } from "@shared/schemas/account";
import { type PayrollAccounts, type PayrollLine, payrollLabels } from "@shared/schemas/payslip";
import { useId, useState } from "react";
import { Input } from "../../components/ui/input";
import { Money } from "../../components/ui/money";
import { NativeSelect } from "../../components/ui/native-select";

const destinationLabels = { pension: "Pension", atp: "ATP" } as const;
const destinations = ["pension", "atp"] as const;

export function usePostingPreview(lines: PayrollLine[], accounts: Account[]) {
  const [choices, setChoices] = useState<PayrollAccounts>({});
  const pensionAccounts = accounts.filter(
    (account) => account.kind === "pension" && account.currency === "DKK" && !account.archivedAt,
  );
  const rows = payrollPostingLines(lines);
  const required = destinations.filter((destination) => rows.some((row) => row.destination === destination));
  const posting: PayrollAccounts = {};
  for (const key of required) {
    const name = destinationLabels[key];
    const suggested = pensionAccounts.find((account) => account.name.toLowerCase() === name.toLowerCase());
    posting[key] = choices[key] ?? (suggested ? { accountId: suggested.id } : { name });
  }
  const ready = required.every((key) => {
    const choice = posting[key];
    return (
      choice &&
      ("name" in choice
        ? Boolean(choice.name.trim())
        : pensionAccounts.some((account) => account.id === choice.accountId))
    );
  });
  return {
    rows,
    required,
    posting,
    ready,
    pensionAccounts,
    reset: () => setChoices({}),
    choose: (key: keyof PayrollAccounts, choice: NonNullable<PayrollAccounts[typeof key]>) =>
      setChoices((current) => ({ ...current, [key]: choice })),
  };
}

export function PostingPreview({
  model,
  net,
  date,
}: {
  model: ReturnType<typeof usePostingPreview>;
  net: number;
  date: string;
}) {
  const id = useId();
  return (
    <section className="space-y-3 rounded-xl border p-3 sm:p-4">
      <h3 className="font-medium">Ledger preview</h3>
      <p className="text-sm text-muted-foreground">
        Posted entries and pension balances will be visible to both partners. Your payslip breakdown stays
        private.
      </p>
      <dl className="space-y-1 text-sm">
        {model.rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: The calculated preview is a static list.
          <div key={index} className="flex justify-between gap-3">
            <dt>
              {payrollLabels[row.code]} ·{" "}
              {row.kind === "transfer"
                ? row.reverse
                  ? "Return from pension"
                  : "Pension transfer"
                : row.kind === "income"
                  ? "Income"
                  : "Expense"}
            </dt>
            <dd>
              <Money currency="DKK" minor={row.amountMinor} />
            </dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t pt-2 font-medium">
          <dt>Bank deposit</dt>
          <dd>
            <Money currency="DKK" minor={net} />
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        Payroll date {date}. A matched bank deposit keeps its original date.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {model.required.map((key) => {
          const label = destinationLabels[key];
          const choice = model.posting[key];
          return (
            <div key={key} className="space-y-2">
              <label htmlFor={`${id}-${key}`} className="text-sm font-medium">
                {label} account
              </label>
              <NativeSelect
                id={`${id}-${key}`}
                className="w-full"
                value={choice && "accountId" in choice ? choice.accountId : ""}
                onChange={(event) =>
                  model.choose(key, event.target.value ? { accountId: event.target.value } : { name: label })
                }
              >
                <option value="">Create a DKK account</option>
                {model.pensionAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </NativeSelect>
              {choice && "name" in choice && (
                <Input
                  aria-label={`New ${label} account name`}
                  value={choice.name}
                  maxLength={80}
                  onChange={(event) => model.choose(key, { name: event.target.value })}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
