import {
  CURRENCY_CODES,
  type CurrencyCode,
  formatMinor,
  minorToDecimalString,
  parseAmount,
} from "@shared/money";
import {
  allocateReceipt,
  RECEIPT_MAX_BYTES,
  RECEIPT_MAX_ITEMS,
  RECEIPT_MIME_TYPES,
  type ReceiptDetails,
  type ReceiptReview,
  type ReceiptScan,
  receiptSaveSchema,
} from "@shared/schemas/receipt";
import { IconCamera, IconUpload } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { api, apiFetch, errorMessage } from "../../lib/api";
import { useAccounts } from "../accounts/api";
import { activeCategories, useCategories } from "../categories/api";
import { invalidateEntryViews } from "../entries/api";

type Line = {
  id: string;
  label: string;
  amount: string;
  discount: string;
  categoryId: string;
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Each caller nests its input or select in this label.
    <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function ReceiptPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  return (
    <figure className="space-y-2 lg:sticky lg:top-4 lg:self-start">
      <figcaption className="break-all text-sm font-medium">{file.name}</figcaption>
      {url &&
        (file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name)) ? (
          <>
            <iframe title="Receipt PDF" src={url} className="h-80 w-full rounded-md border bg-muted" />
            <a href={url} target="_blank" rel="noreferrer" className="text-sm underline">
              Open PDF preview
            </a>
          </>
        ) : (
          <img
            src={url}
            alt="Uploaded receipt"
            className="max-h-[70vh] w-full rounded-md border bg-muted object-contain"
          />
        ))}
    </figure>
  );
}

function ReceiptReviewForm({
  review,
  onCancel,
  onSaved,
}: {
  review: ReceiptReview;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const accounts = useAccounts();
  const categories = useCategories("expense");
  const tree = activeCategories(categories.data ?? []);
  const names = new Map(
    tree.flatMap((category) => [
      [category.id, category.name] as const,
      ...category.children.map((child) => [child.id, `${category.name} → ${child.name}`] as const),
    ]),
  );
  const initialAmount = (value: number | null) =>
    value !== null && review.currency ? minorToDecimalString(value, review.currency) : "";

  const [merchant, setMerchant] = useState(review.merchant ?? "");
  const [date, setDate] = useState(review.date ?? "");
  const [currency, setCurrency] = useState<CurrencyCode | "">(review.currency ?? "");
  const [total, setTotal] = useState(initialAmount(review.totalMinor));
  const [basketDiscount, setBasketDiscount] = useState(initialAmount(review.basketDiscountMinor));
  const [accountId, setAccountId] = useState("");
  const [checked, setChecked] = useState(false);
  const [lines, setLines] = useState<Line[]>(() =>
    review.items.map((item) => ({
      id: crypto.randomUUID(),
      label: item.label,
      amount: initialAmount(item.amountMinor),
      discount: initialAmount(item.discountMinor),
      categoryId: item.categoryId ?? "",
    })),
  );
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const saveInFlight = useRef(false);
  const matchingAccounts = (accounts.data ?? []).filter(
    (account) => !account.archivedAt && account.currency === currency,
  );
  const matchingAccount = matchingAccounts.find((account) => account.id === accountId);
  const parse = (input: string) => {
    const result = currency ? parseAmount(input, currency) : null;
    return result?.ok ? result.minor : null;
  };
  const items = lines.map((line) => ({
    label: line.label,
    categoryId: names.has(line.categoryId) ? line.categoryId : null,
    amountMinor: parse(line.amount),
    discountMinor: parse(line.discount),
  }));
  const totalMinor = parse(total);
  const basketDiscountMinor = parse(basketDiscount);
  const allocation = allocateReceipt(items, basketDiscountMinor, totalMinor);
  const submission = receiptSaveSchema.safeParse({
    scanId: review.scanId,
    fileDigest: review.fileDigest,
    proof: review.proof,
    merchant,
    date,
    currency,
    totalMinor,
    basketDiscountMinor,
    accountId,
    items,
  });
  const canSave = submission.success && allocation.ok && !!matchingAccount && (!review.incomplete || checked);

  function updateLine(id: string, change: Partial<Line>) {
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...change } : line)));
  }

  async function save() {
    if (!canSave || !submission.success || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setFailure("");
    try {
      const result = await api.post<{ id: string }>("/api/receipts", submission.data);
      void invalidateEntryViews(queryClient);
      onSaved(result.id);
    } catch (error) {
      setFailure(errorMessage(error, "Couldn't save the receipt. Try again."));
      void accounts.refetch();
      void categories.refetch();
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <h2 className="text-lg font-semibold">Review receipt</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Merchant">
            <Input maxLength={200} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </Field>
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Receipt currency">
            <NativeSelect
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value as CurrencyCode | "");
                setAccountId("");
              }}
            >
              <option value="">Choose currency</option>
              {CURRENCY_CODES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Payment account">
            <NativeSelect value={matchingAccount?.id ?? ""} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose account</option>
              {matchingAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Printed total">
            <Input
              inputMode="decimal"
              maxLength={20}
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
          </Field>
          <Field label="Basket discount">
            <Input
              inputMode="decimal"
              maxLength={20}
              value={basketDiscount}
              onChange={(e) => setBasketDiscount(e.target.value)}
            />
          </Field>
        </div>
        {currency && accounts.isSuccess && !matchingAccounts.length && (
          <p role="status" className="text-sm text-destructive">
            An active {currency} account is required to save this receipt.
          </p>
        )}
        {(accounts.isError || categories.isError) && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void accounts.refetch();
              void categories.refetch();
            }}
          >
            Reload accounts and categories
          </Button>
        )}
        {review.categorizationFailed && (
          <p className="text-sm text-muted-foreground">
            Category suggestions are unavailable. Assign each item below.
          </p>
        )}
        {review.incomplete && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            The scan may have missed or repeated items. I checked the receipt and corrected the list.
          </label>
        )}
        <ol aria-label="Receipt items" className="space-y-2">
          {lines.map((line, index) => {
            const share = allocation.ok ? (allocation.basketShares[index] ?? 0) : null;
            const item = items[index];
            return (
              <li key={line.id} className="space-y-2 rounded-md border p-3">
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field label={`Item ${index + 1}`}>
                      <Input
                        maxLength={200}
                        value={line.label}
                        onChange={(e) => updateLine(line.id, { label: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remove item ${index + 1}`}
                    onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))}
                  >
                    Remove
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Amount">
                    <Input
                      inputMode="decimal"
                      maxLength={20}
                      aria-invalid={item?.amountMinor === null}
                      placeholder="Check amount"
                      value={line.amount}
                      onChange={(e) => updateLine(line.id, { amount: e.target.value })}
                    />
                  </Field>
                  <Field label="Item discount">
                    <Input
                      inputMode="decimal"
                      maxLength={20}
                      aria-invalid={item?.discountMinor === null}
                      placeholder="Check discount"
                      value={line.discount}
                      onChange={(e) => updateLine(line.id, { discount: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Category">
                  <NativeSelect
                    value={item?.categoryId ?? ""}
                    onChange={(e) => updateLine(line.id, { categoryId: e.target.value })}
                  >
                    <option value="">Assign category</option>
                    {[...names].map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                {currency && share !== null && share > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Basket discount share {formatMinor(share, currency)}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <Button
          type="button"
          variant="outline"
          disabled={lines.length >= RECEIPT_MAX_ITEMS}
          onClick={() =>
            setLines((current) => [
              ...current,
              {
                id: crypto.randomUUID(),
                label: "",
                amount: "",
                discount: "0",
                categoryId: "",
              },
            ])
          }
        >
          Add item
        </Button>
        {allocation.ok && currency ? (
          <div className="rounded-md border bg-muted/40 p-3">
            <h3 className="font-medium">Category totals</h3>
            <ul className="space-y-1 text-sm">
              {[...allocation.totals].map(([id, amount]) => (
                <li key={id} className="flex justify-between gap-2">
                  <span>{names.get(id)}</span>
                  <span>{formatMinor(amount, currency)}</span>
                </li>
              ))}
            </ul>
            {items.some((item) => !item.categoryId) && (
              <p className="text-sm text-destructive">Assign a category to every item.</p>
            )}
          </div>
        ) : (
          !allocation.ok && (
            <p role="status" className="text-sm text-destructive">
              {allocation.message}
            </p>
          )
        )}
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!canSave || saving}>
            {saving ? "Saving…" : "Save expenses"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function SavedReceipt({ id }: { id: string }) {
  const result = useQuery({
    queryKey: ["entries", "receipt", id],
    queryFn: () => api.get<ReceiptDetails>(`/api/receipts/${encodeURIComponent(id)}`),
  });
  if (result.isPending) return <p role="status">Loading receipt…</p>;
  if (result.isError) return <p role="alert">{errorMessage(result.error, "Couldn't load the receipt.")}</p>;
  const { merchant, date, totalMinor, currency, expenses } = result.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{merchant}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p>
          {date} · {formatMinor(totalMinor, currency)}
        </p>
        <p className="break-all text-sm text-muted-foreground">Receipt {id}</p>
        {expenses.length ? (
          <ul className="space-y-1">
            {expenses.map((expense) => (
              <li key={expense.id} className="flex justify-between gap-2">
                <span>{expense.categoryName ?? "Expense"}</span>
                <span>{formatMinor(expense.amountMinor, expense.currency)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">This receipt has no remaining expenses.</p>
        )}
        <Link to="/" search={{ month: date.slice(0, 7) }} className="text-sm underline">
          View month
        </Link>
      </CardContent>
    </Card>
  );
}

export function ReceiptImport({ showReceipt }: { showReceipt: (id: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<ReceiptReview | null>(null);
  const [failure, setFailure] = useState("");
  const [scanning, setScanning] = useState(false);
  const request = useRef<AbortController | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  function clear() {
    request.current?.abort();
    setFile(null);
    setReview(null);
    setFailure("");
    setScanning(false);
  }

  async function scan(selected: File) {
    clear();
    const extension = selected.name.split(".").pop()?.toLowerCase();
    const mime =
      selected.type ||
      (
        {
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          png: "image/png",
          webp: "image/webp",
          pdf: "application/pdf",
        } as Record<string, string>
      )[extension ?? ""];
    if (
      !RECEIPT_MIME_TYPES.some((type) => type === mime) ||
      !selected.size ||
      selected.size > RECEIPT_MAX_BYTES
    ) {
      setFailure("Choose a JPEG, PNG, WebP or PDF receipt up to 4 MiB.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setFile(selected);
    setScanning(true);
    try {
      const base64 = await readBase64(selected);
      if (controller.signal.aborted) return;
      const result = await apiFetch<ReceiptScan>(
        "POST",
        "/api/receipts/scan",
        { mime, base64 },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if ("receipt" in result) {
        clear();
        showReceipt(result.receipt.id);
      } else {
        setReview(result.review);
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setFailure(errorMessage(error, "Couldn't scan the receipt. Try again."));
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        {file && review ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <ReceiptPreview file={file} />
            <ReceiptReviewForm
              review={review}
              onCancel={clear}
              onSaved={(id) => {
                clear();
                showReceipt(id);
              }}
            />
          </div>
        ) : (
          <>
            <h2 className="text-lg font-semibold">Scan a receipt</h2>
            <p className="text-sm text-muted-foreground">JPEG, PNG, WebP or PDF up to 4 MiB.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => upload.current?.click()}>
                <IconUpload />
                {file ? "Replace file" : "Choose file"}
              </Button>
              <Button type="button" variant="outline" onClick={() => camera.current?.click()}>
                <IconCamera />
                Take photo
              </Button>
              {file && failure && (
                <Button type="button" variant="outline" onClick={() => void scan(file)}>
                  Retry scan
                </Button>
              )}
              {file && (
                <Button type="button" variant="ghost" onClick={clear}>
                  Cancel
                </Button>
              )}
            </div>
            {scanning && <p role="status">Scanning {file?.name}…</p>}
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
          </>
        )}
        <input
          ref={upload}
          type="file"
          hidden
          accept={RECEIPT_MIME_TYPES.join(",")}
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void scan(selected);
          }}
        />
        <input
          ref={camera}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void scan(selected);
          }}
        />
      </CardContent>
    </Card>
  );
}
