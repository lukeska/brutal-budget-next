import { ReceiptImport } from "@client/features/import/ReceiptImport";
import type { ReceiptReview } from "@shared/schemas/receipt";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const review: ReceiptReview = {
  scanId: "5da902aa-be4e-4e71-9013-eec4d677ae86",
  fileDigest: "a".repeat(64),
  proof: "b".repeat(64),
  merchant: "Market",
  date: "2026-10-01",
  currency: "EUR",
  totalMinor: 4280,
  basketDiscountMinor: 0,
  incomplete: false,
  categorizationFailed: false,
  items: [
    { label: "Apples", amountMinor: null, discountMinor: 0, categoryId: null },
    { label: "Soap", amountMinor: 870, discountMinor: 0, categoryId: "cleaning" },
  ],
};

function renderImport() {
  const saved = vi.fn();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:receipt");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (path) => {
    const body = {
      "/api/receipts/scan": { review },
      "/api/receipts": { id: review.scanId },
      "/api/accounts": [
        { id: "joint", name: "Joint", currency: "EUR", archivedAt: null },
        { id: "usd", name: "US Card", currency: "USD", archivedAt: null },
      ],
      "/api/categories?type=expense": [
        {
          id: "shopping",
          name: "Shopping",
          archived: false,
          children: [
            { id: "food", name: "Food", archived: false },
            { id: "cleaning", name: "Cleaning", archived: false },
          ],
        },
      ],
    }[String(path)];
    return Response.json(body);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <ReceiptImport showReceipt={saved} />
    </QueryClientProvider>,
  );
  const file = new File(["receipt"], "receipt.png", { type: "image/png" });
  fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
    target: { files: [file] },
  });
  return { saved, fetch, revoke };
}

afterEach(() => vi.restoreAllMocks());

it("keeps save disabled until a scan correction balances and every item has a category", async () => {
  const user = userEvent.setup();
  const { saved, fetch, revoke } = renderImport();
  await screen.findByRole("heading", { name: "Review receipt" });
  const save = screen.getByRole("button", { name: "Save expenses" });
  await screen.findByRole("option", { name: "Joint" });
  expect(screen.queryByRole("option", { name: "US Card" })).toBeNull();
  await user.selectOptions(screen.getByLabelText("Payment account"), "joint");
  expect(save).toBeDisabled();
  await user.type(screen.getAllByLabelText("Amount", { exact: true })[0]!, "34,10");
  expect(save).toBeDisabled();
  await user.selectOptions(screen.getAllByLabelText("Category")[0]!, "food");
  expect(save).toBeEnabled();
  await user.click(save);
  await waitFor(() => expect(saved).toHaveBeenCalledWith(review.scanId));
  const request = fetch.mock.calls.find(([path]) => path === "/api/receipts")?.[1];
  expect(JSON.parse(String(request?.body))).toMatchObject({
    accountId: "joint",
    totalMinor: 4280,
    items: [
      { amountMinor: 3410, categoryId: "food" },
      { amountMinor: 870, categoryId: "cleaning" },
    ],
  });
  expect(revoke).toHaveBeenCalledWith("blob:receipt");
});

it("discards the preview on cancel without saving expenses", async () => {
  const user = userEvent.setup();
  const { fetch, revoke } = renderImport();
  await screen.findByRole("heading", { name: "Review receipt" });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("heading", { name: "Scan a receipt" })).toBeVisible();
  expect(revoke).toHaveBeenCalledWith("blob:receipt");
  expect(fetch.mock.calls.some(([path]) => path === "/api/receipts")).toBe(false);
});
