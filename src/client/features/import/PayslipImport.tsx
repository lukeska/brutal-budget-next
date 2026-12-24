import {
  type DepositCandidate,
  type PayrollLine,
  type Payslip,
  payrollCodes,
  payrollLabels,
  payrollNet,
  payslipSaveSchema,
} from "@shared/schemas/payslip";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button, buttonVariants } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Money } from "../../components/ui/money";
import { NativeSelect } from "../../components/ui/native-select";
import { ApiError, api, errorMessage } from "../../lib/api";
import { useAccounts } from "../accounts/api";
import { invalidateEntryViews } from "../entries/api";
import { findDeposits, payslipsKey } from "../payslips/api";
import { PostingPreview, usePostingPreview } from "../payslips/PostingPreview";
import { useSettings } from "../settings/api";
import {
  danishAmount,
  danishMinor,
  normalizeLine,
  type PayslipPreview,
  previewPayslip,
  type ReviewLine,
} from "./payslip-pdf";

interface Duplicate {
  matches: Pick<Payslip, "id" | "payDate" | "netMinor">[];
  samePayroll: boolean;
  partnerMatches?: boolean;
}

export function PayslipImport({ ownerId, onSaved }: { ownerId: string; onSaved: (id: string) => void }) {
  const [file, setFile] = useState<{ preview: PayslipPreview; fingerprint: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selection = useRef(0);

  async function read(selected: File) {
    const request = ++selection.current;
    setBusy(true);
    setError("");
    setFile(undefined);
    try {
      const parsed = await previewPayslip(selected);
      if (request === selection.current) setFile(parsed);
    } catch (failure) {
      if (request === selection.current)
        setError(failure instanceof Error ? failure.message : "Unable to read this PDF.");
    } finally {
      if (request === selection.current) setBusy(false);
    }
  }

  return file ? (
    <Review
      initial={file.preview}
      fingerprint={file.fingerprint}
      ownerId={ownerId}
      onSaved={onSaved}
      onCancel={() => setFile(undefined)}
    />
  ) : (
    <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <p className="text-sm text-muted-foreground">
        Choose a text-based Danish payslip PDF. The original file stays on this device.
      </p>
      <label className="block space-y-2" htmlFor="payslip-pdf">
        <span className="text-sm font-medium">Payslip PDF</span>
        <Input
          id="payslip-pdf"
          type="file"
          accept="application/pdf,.pdf"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void read(selected);
          }}
        />
      </label>
      {busy && <p role="status">Reading payslip…</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

function Review({
  initial,
  fingerprint,
  ownerId,
  onSaved,
  onCancel,
}: {
  initial: PayslipPreview;
  fingerprint: string;
  ownerId: string;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [recipientId, setRecipientId] = useState(ownerId);
  const [candidates, setCandidates] = useState<DepositCandidate[]>();
  const [entryId, setEntryId] = useState<string>();
  const [accountId, setAccountId] = useState("");
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const accounts = useAccounts();
  const { data: settings } = useSettings();
  const recipientName = recipientId === ownerId ? (settings?.me.name ?? "Me") : settings?.partner?.name;
  const dkk =
    accounts.data?.filter((account) => account.currency === "DKK" && !account.archivedAt && !account.kind) ??
    [];
  const selectedAccount = accountId || (dkk.length === 1 ? (dkk[0]?.id ?? "") : "");
  const net = danishMinor(draft.net);
  const lines = draft.lines.flatMap((line): PayrollLine[] => {
    const normalized = normalizeLine(line);
    return normalized ? [normalized] : [];
  });
  const computed = payrollNet(lines);
  const posting = usePostingPreview(lines, accounts.data ?? []);
  const reconciled =
    net !== undefined &&
    net > 0 &&
    computed === net &&
    lines.length === draft.lines.length &&
    lines.some((line) => line.code === "gross");

  function editLine(index: number, patch: Partial<ReviewLine>) {
    setDraft({
      ...draft,
      lines: draft.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)),
    });
  }

  async function search() {
    setBusy(true);
    setError("");
    try {
      const matches = await findDeposits(draft.payDate, net ?? 0, recipientId);
      setCandidates(matches);
      setEntryId(matches.length <= 1 ? (matches[0]?.id ?? "") : undefined);
      setDuplicate(undefined);
    } catch (failure) {
      setError(errorMessage(failure, "Could not look up deposits. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function save(confirmedDuplicate?: Duplicate) {
    const selected = candidates?.find((candidate) => candidate.id === entryId);
    const payload = payslipSaveSchema.safeParse({
      ownerId: recipientId,
      importerId: ownerId,
      fingerprint,
      periodStart: draft.periodStart,
      periodEnd: draft.periodEnd,
      payDate: draft.payDate,
      netMinor: net,
      lines,
      reviewedIds: confirmedDuplicate?.matches.map((match) => match.id),
      reviewedPartnerMatches: confirmedDuplicate?.partnerMatches,
      posting: posting.posting,
      deposit: selected
        ? { entryId: selected.id, version: selected.version }
        : { accountId: selectedAccount },
    });
    if (!payload.success) {
      setError(payload.error.issues[0]?.message ?? "Check the payslip fields.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const slip = await api.post<Payslip>("/api/payslips", payload.data);
      void client.invalidateQueries({ queryKey: payslipsKey });
      void invalidateEntryViews(client);
      onSaved(slip.id);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "possible_duplicate") {
        const conflict = failure.body as Duplicate;
        setDuplicate((previous) => {
          const matches = new Map(previous?.matches.map((match) => [match.id, match]));
          for (const match of conflict.matches) matches.set(match.id, match);
          return {
            ...conflict,
            matches: [...matches.values()],
            partnerMatches: previous?.partnerMatches || conflict.partnerMatches,
          };
        });
      } else {
        setError(errorMessage(failure, "Could not save this payslip. Try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  const dates = [
    ["periodStart", "Period start"],
    ["periodEnd", "Period end"],
    ["payDate", "Payment date"],
  ] as const;
  const ready =
    entryId !== undefined && Boolean(entryId || selectedAccount) && !!accounts.data && posting.ready;
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Review payslip</h2>
      {candidates ? (
        <fieldset disabled={busy} className="space-y-4">
          <legend className="mb-2 font-medium">Salary deposit</legend>
          <p>
            Take-home pay for {recipientName} <Money currency="DKK" minor={computed} />
          </p>
          {candidates.length ? (
            <label className="block space-y-2" htmlFor="payslip-existing-deposit">
              <span className="text-sm font-medium">Match an existing deposit</span>
              <NativeSelect
                id="payslip-existing-deposit"
                className="w-full"
                value={entryId ?? "choose"}
                onChange={(event) => {
                  setEntryId(event.target.value === "choose" ? undefined : event.target.value);
                  setDuplicate(undefined);
                }}
              >
                <option value="choose" disabled>
                  Choose a deposit
                </option>
                {candidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.date} · {candidate.account} · {candidate.category}
                  </option>
                ))}
                <option value="">Create a new deposit instead</option>
              </NativeSelect>
            </label>
          ) : (
            <p className="text-sm text-muted-foreground">
              No matching DKK deposit was found near the payment date.
            </p>
          )}
          {entryId === "" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-2" htmlFor="payslip-account">
                <span className="text-sm font-medium">Receiving account</span>
                <NativeSelect
                  id="payslip-account"
                  className="w-full"
                  value={selectedAccount}
                  onChange={(event) => setAccountId(event.target.value)}
                >
                  <option value="">Choose a DKK account</option>
                  {dkk.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </div>
          )}
          <PostingPreview model={posting} net={computed} date={draft.payDate} />
          {duplicate && (
            <div className="space-y-2 rounded-xl border p-3">
              <p role="alert">
                {duplicate.samePayroll
                  ? "A payslip with these figures is already saved."
                  : "You already have payroll for this period. Check whether this is a separate payment."}
              </p>
              {duplicate.matches.map((match) => (
                <Link
                  key={match.id}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  to="/import"
                  search={{ mode: "payslip", payslip: match.id }}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {match.payDate} · <Money currency="DKK" minor={match.netMinor} />
                  <span className="sr-only"> (opens in a new tab)</span>
                </Link>
              ))}
              {!duplicate.samePayroll && (
                <Button disabled={!ready} onClick={() => void save(duplicate)}>
                  Save separate payment
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setCandidates(undefined);
                setDuplicate(undefined);
                setError("");
              }}
            >
              Back
            </Button>
            <Button variant="outline" onClick={() => void search()}>
              Refresh matches
            </Button>
            {!duplicate && (
              <Button disabled={!ready} onClick={() => void save()}>
                {entryId ? "Link and save payslip" : "Create deposit and save"}
              </Button>
            )}
          </div>
        </fieldset>
      ) : (
        <fieldset disabled={busy} className="space-y-4">
          <label className="block space-y-2" htmlFor="payslip-owner">
            <span className="text-sm font-medium">Payslip belongs to</span>
            <NativeSelect
              id="payslip-owner"
              className="w-full"
              value={recipientId}
              onChange={(event) => {
                setRecipientId(event.target.value);
                setCandidates(undefined);
                setEntryId(undefined);
                setAccountId("");
                posting.reset();
                setDuplicate(undefined);
                setError("");
              }}
            >
              <option value={ownerId}>{settings?.me.name ? `${settings.me.name} (me)` : "Me"}</option>
              {settings?.partner && <option value={settings.partner.id}>{settings.partner.name}</option>}
            </NativeSelect>
          </label>
          {recipientId !== ownerId && (
            <p className="text-sm text-muted-foreground">
              You and {recipientName} can open this payslip. Its totals will appear in {recipientName}’s
              Payroll report.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {dates.map(([key, label]) => (
              <label key={key} className="space-y-2" htmlFor={`payslip-${key}`}>
                <span className="text-sm font-medium">{label}</span>
                <Input
                  id={`payslip-${key}`}
                  type="date"
                  value={draft[key]}
                  onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <ul className="space-y-2" aria-label="Payroll lines">
            {draft.lines.map((line, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: The source rows are not reordered, inserted or removed.
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-end gap-2 rounded-xl bg-muted/50 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]"
              >
                <span className="col-span-2 break-words text-sm sm:col-span-1 sm:self-center">
                  {line.label}
                  <span className="block text-xs text-muted-foreground">
                    {line.paid ? "Paid" : "Deducted"}
                  </span>
                </span>
                <NativeSelect
                  aria-label={`Category for ${line.label}`}
                  value={line.code}
                  onChange={(event) => editLine(index, { code: event.target.value as ReviewLine["code"] })}
                >
                  <option value="">Choose category</option>
                  {payrollCodes.map((code) => (
                    <option key={code} value={code}>
                      {payrollLabels[code]}
                    </option>
                  ))}
                </NativeSelect>
                <Input
                  aria-label={`Amount for ${line.label}`}
                  inputMode="decimal"
                  value={line.amount}
                  onChange={(event) => editLine(index, { amount: event.target.value })}
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-4">
            <label className="max-w-40 space-y-2" htmlFor="payslip-net">
              <span className="text-sm font-medium">Printed net pay (DKK)</span>
              <Input
                id="payslip-net"
                inputMode="decimal"
                value={draft.net}
                onChange={(event) => setDraft({ ...draft, net: event.target.value })}
              />
            </label>
            <p className="pb-2 text-sm">
              Calculated net pay <strong>{danishAmount(computed)} DKK</strong>
            </p>
          </div>
          {!reconciled && (
            <p className="text-sm text-destructive" role="status">
              Check the payroll categories and amounts. The lines must add up to the printed net pay.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              disabled={
                !reconciled || !draft.payDate || !draft.periodStart || draft.periodStart > draft.periodEnd
              }
              onClick={() => void search()}
            >
              Find salary deposit
            </Button>
          </div>
        </fieldset>
      )}
      {busy && <p role="status">Working…</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
