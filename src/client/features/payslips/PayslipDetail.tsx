import { type DepositCandidate, type Payslip, payrollLabels } from "@shared/schemas/payslip";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonVariants } from "../../components/ui/button";
import { Money } from "../../components/ui/money";
import { api, errorMessage } from "../../lib/api";
import { findDeposits, payslipsKey, usePayslip } from "./api";

export function PayslipDetail({
  id,
  ownerId,
  onRemoved,
}: {
  id: string;
  ownerId: string;
  onRemoved: () => void;
}) {
  const { data: slip, isPending, isError } = usePayslip(ownerId, id);
  const client = useQueryClient();
  const [matches, setMatches] = useState<DepositCandidate[]>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/payslips/${id}`;

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure, "The payslip could not be updated. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function updateDeposit(match?: DepositCandidate) {
    await act(async () => {
      const updated = match
        ? await api.patch<Payslip>(`${path}/deposit`, { entryId: match.id, version: match.version })
        : await api.delete<Payslip>(`${path}/deposit`);
      client.setQueryData([...payslipsKey, ownerId, "detail", id], updated);
      void client.invalidateQueries({ queryKey: payslipsKey });
      setMatches(undefined);
    });
  }

  if (isPending) return <p role="status">Loading payslip…</p>;
  if (isError || !slip) return <p role="alert">This payslip could not be loaded.</p>;
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Saved payslip</h2>
        <Link
          className={buttonVariants({ variant: "outline", size: "sm" })}
          to="/statistics"
          search={{ view: "payroll", year: Number(slip.payDate.slice(0, 4)) }}
        >
          Payroll statistics
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Pay period {slip.periodStart} to {slip.periodEnd} · Paid {slip.payDate}
      </p>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-2">
        {slip.lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Saved payroll lines are immutable and position is their identity.
          <div className="contents" key={index}>
            <dt>{payrollLabels[line.code]}</dt>
            <dd className="text-right">
              <Money currency="DKK" minor={line.amountMinor} />
            </dd>
          </div>
        ))}
        <dt className="border-t pt-2 font-semibold">Net pay</dt>
        <dd className="border-t pt-2 text-right font-semibold">
          <Money currency="DKK" minor={slip.netMinor} />
        </dd>
      </dl>
      <div className="space-y-2">
        <p className="text-sm">{slip.entryId ? "Salary deposit linked" : "No linked salary deposit"}</p>
        {slip.entryId ? (
          <Button variant="outline" disabled={busy} onClick={() => void updateDeposit()}>
            Unlink deposit
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void act(async () => setMatches(await findDeposits(slip.payDate, slip.netMinor)))}
          >
            Find replacement deposit
          </Button>
        )}
        {matches?.length === 0 && <p className="text-sm text-muted-foreground">No matching deposit found.</p>}
        {matches?.map((match) => (
          <div
            key={match.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2 text-sm"
          >
            <span>
              {match.date} · {match.account} · {match.category}
            </span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void updateDeposit(match)}>
              Link deposit
            </Button>
          </div>
        ))}
      </div>
      {confirm ? (
        <div className="space-y-2 rounded-xl border p-3">
          <p>Remove this payslip from payroll reports? The bank deposit will stay in the budget.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api.delete(path);
                  void client.invalidateQueries({ queryKey: payslipsKey });
                  onRemoved();
                })
              }
            >
              Remove payslip
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>
          Remove payslip
        </Button>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
