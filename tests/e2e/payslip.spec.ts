import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { v7 } from "uuid";

function fixture(day: string, period: string) {
  const rows: [string, number, number][] = [
    ["Danløn", 35, 780],
    [`Lønperiode: ${period}`, 35, 748],
    [`Dispositionsdag: ${day}.01.2026`, 35, 730],
    ["Tekst", 35, 695],
    ["Grundlag", 280, 695],
    ["Sats", 350, 695],
    ["Udbetalt", 400, 695],
    ["Trukket", 470, 695],
    ["Grundløn", 35, 675],
    ["50.000,00", 415, 675],
    ["ATP af løn", 35, 657],
    ["99,00", 500, 657],
    ["Pension", 35, 639],
    ["5.000,00", 485, 639],
    ["AM-bidrag", 35, 621],
    ["3.592,00", 485, 621],
    ["A-skat", 35, 603],
    ["9.865,00", 485, 603],
    ["Frokostordning", 35, 585],
    ["350,00", 495, 585],
    ["Til udbetaling", 35, 567],
    ["31.094,00", 415, 567],
    ["Saldo", 35, 397],
    ["A-skat", 35, 379],
    ["94.500,00", 485, 379],
  ];
  const stream = rows.map(([value, x, y]) => `BT /F1 11 Tf ${x} ${y} Td (${value}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

test("imports Danløn locally and records payroll with one net deposit", async ({ page, baseURL }, info) => {
  test.setTimeout(60_000);
  const [day, period] =
    info.project.name === "mobile"
      ? (["18", "01.11.2025 - 30.11.2025"] as const)
      : (["02", "01.12.2025 - 31.12.2025"] as const);
  await page.goto("/login");
  await page.getByLabel("Email").fill("alice@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  const headers = { origin: new URL(baseURL ?? "http://localhost:4173").origin };
  const account = await page.request.post("/api/accounts", {
    headers,
    data: { id: v7(), name: `Payroll ${info.project.name}`, currency: "DKK", openingMinor: 0 },
  });
  expect(account.status(), await account.text()).toBe(201);
  const { id: accountId } = await account.json();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.postData()) requests.push(request.postData() ?? "");
  });
  await page.goto("/import?mode=payslip");
  await page.getByLabel("Payslip PDF").setInputFiles({
    name: "Local synthetic.pdf",
    mimeType: "application/pdf",
    buffer: fixture(day, period),
  });
  await expect(page.getByLabel("Printed net pay (DKK)")).toHaveValue("31.094,00");
  const people = await (await page.request.get("/api/settings")).json();
  const forPartner = info.project.name === "mobile";
  const ownerId = forPartner ? people.partner.id : people.me.id;
  if (forPartner) await page.getByLabel("Payslip belongs to").selectOption({ label: "Bob" });
  await page.getByRole("button", { name: "Find salary deposit" }).click();
  await page.getByLabel("Receiving account").selectOption(accountId);
  await expect(page.getByRole("heading", { name: "Ledger preview" })).toBeVisible();
  await expect(page.getByLabel("Pension account", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Create deposit and save" }).click();
  await expect(page.getByRole("heading", { name: "Saved payslip" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Posted to ledger", { exact: true })).toBeVisible();
  expect(requests.join(" ")).not.toMatch(/Local synthetic|%PDF|Danløn/);
  await page.getByRole("link", { name: "Payroll statistics" }).click();
  if (forPartner) {
    await expect(page.getByRole("heading", { name: "Imported for your partner" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Payroll totals in DKK" })).toHaveCount(0);
  } else {
    await expect(page.getByRole("heading", { name: "Payroll totals in DKK" })).toBeVisible();
    await expect(page.getByText("Taxes withheld").first()).toBeVisible();
    await expect(page.getByText("Unavailable").first()).toBeVisible();
  }
  const records = (await (await page.request.get("/api/payslips?year=2026")).json()) as {
    id: string;
    entryId: string;
    payDate: string;
    ownerId: string;
  }[];
  const saved = records.filter((slip) => slip.payDate === `2026-01-${day}`);
  expect(saved).toHaveLength(1);
  expect(saved[0]?.ownerId).toBe(ownerId);
  const { id, entryId } = saved[0]!;
  const deposit = await (await page.request.get(`/api/entries/${entryId}`)).json();
  expect(deposit).toMatchObject({
    kind: "transfer",
    toAmountMinor: 3109400,
    currency: "DKK",
    toAccountId: accountId,
    userId: ownerId,
  });
  await page.goto(`/import?mode=payslip&payslip=${id}`);
  await page.getByRole("button", { name: "Undo payroll posting" }).click();
  await page.getByRole("button", { name: "Confirm undo" }).click();
  await expect(page.getByRole("button", { name: "Post to ledger" })).toBeVisible();
  expect((await page.request.delete(`/api/payslips/${id}`, { headers, data: {} })).status()).toBe(204);
  expect(
    (await page.request.delete(`/api/entries/${entryId}?version=3`, { headers, data: {} })).status(),
  ).toBe(204);
});

test("reads the supplied local Danløn sample without saving", async ({ page }) => {
  const path = process.env.PAYSLIP_SAMPLE_PATH;
  test.skip(!path, "Set PAYSLIP_SAMPLE_PATH for local validation of the supplied template");
  if (!path) return;
  await page.goto("/login");
  await page.getByLabel("Email").fill("alice@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  await page.goto("/import?mode=payslip");
  await page
    .getByLabel("Payslip PDF")
    .setInputFiles({ name: "Local sample.pdf", mimeType: "application/pdf", buffer: await readFile(path) });
  await expect(page.getByLabel("Printed net pay (DKK)")).toHaveValue(/\d+,\d{2}/);
  await expect(page.getByRole("button", { name: "Find salary deposit" })).toBeEnabled();
});
