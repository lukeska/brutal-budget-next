import { allocateReceipt } from "@shared/schemas/receipt";
import { expect, it } from "vitest";

it("allocates a basket discount by largest remainder with ties in receipt order", () => {
  const items = Array.from({ length: 3 }, (_, i) => ({
    label: "Item",
    categoryId: i === 1 ? "cleaning" : "food",
    amountMinor: 100,
    discountMinor: 0,
  }));
  const result = allocateReceipt(items, 1, 299);
  expect(result).toEqual({
    ok: true,
    basketShares: [1, 0, 0],
    totals: new Map([
      ["food", 199],
      ["cleaning", 100],
    ]),
  });
});

it("applies item discounts before splitting and requires a balanced receipt", () => {
  const items = [
    { label: "Weighted produce", categoryId: "food", amountMinor: 3610, discountMinor: 200 },
    { label: "Soap", categoryId: "cleaning", amountMinor: 870, discountMinor: 0 },
  ];
  expect(allocateReceipt(items, 0, 4280)).toMatchObject({
    ok: true,
    totals: new Map([
      ["food", 3410],
      ["cleaning", 870],
    ]),
  });
  expect(allocateReceipt(items, 0, 4279)).toMatchObject({ ok: false });
  expect(allocateReceipt([{ ...items[0]!, amountMinor: null }], 0, 3410)).toMatchObject({ ok: false });
});
