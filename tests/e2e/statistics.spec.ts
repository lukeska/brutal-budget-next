import { expect, test } from "@playwright/test";

test("compares the same months across years and opens the yearly budget", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("alice@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });

  await page.clock.setFixedTime(new Date("2026-03-15T12:00:00Z"));
  await page.route(/\/api\/stats\/\d{4}$/, async (route) => {
    const year = Number(route.request().url().slice(-4));
    const january = 10000 * (year - 2020);
    const categoryMonths = [january, ...Array<number>(10).fill(0), 90000];
    await route.fulfill({
      json: {
        year,
        baseCurrency: "EUR",
        months: categoryMonths.map((expenseMinor, index) => ({
          month: `${year}-${String(index + 1).padStart(2, "0")}`,
          incomeMinor: 0,
          expenseMinor,
          netMinor: -expenseMinor,
        })),
        byCategory: [
          {
            categoryId: "home",
            name: "Household category with a long name",
            icon: "home",
            colour: "#555555",
            type: "expense",
            months: categoryMonths,
            totalMinor: january + 90000,
          },
        ],
        waitingCount: 0,
        latestRates: { date: null, rates: {} },
      },
    });
  });

  await page.goto("/statistics");
  await page.getByRole("link", { name: "Trends" }).click();
  await expect(page.getByText("2022–2026")).toBeVisible();
  await expect(page.getByText("January–February in each year")).toBeVisible();
  const comparison = page.getByRole("list", { name: "Expense category changes" });
  await expect(comparison).toContainText("+20%");
  await page.getByLabel("Earlier year").selectOption({ label: "2023" });
  await expect(comparison).toContainText("+100%");
  await page.getByRole("radio", { name: "Net" }).click();
  await expect(page.getByRole("radio", { name: "Net" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "Full years" }).click();
  await expect(page.getByText("2021–2025")).toBeVisible();
  await expect(page.getByText("Complete calendar years")).toBeVisible();
  await expect(page.getByRole("link", { name: /2025 monthly budget/ })).toContainText(/1,400/);
  await page.getByRole("button", { name: "Previous five-year window" }).click();
  await expect(page.getByText("2020–2024")).toBeVisible();
  await expect(page.getByRole("list", { name: "Annual totals" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
  await page.getByRole("link", { name: /2024 monthly budget/ }).click();
  await expect(page).toHaveURL(/\/statistics\?year=2024$/);
  await expect(page.getByRole("button", { name: "Previous year" })).toBeVisible();
});
