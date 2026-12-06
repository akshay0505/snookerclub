import { expect, test, type Page } from "@playwright/test";
import { addProduct, parseRupees } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

const outstanding = async (page: Page) => {
  const fig = page
    .getByRole("region", { name: "Credit Recovery Centre" })
    .getByText("Total outstanding")
    .locator("xpath=following-sibling::p[1]");
  await expect(fig).toHaveText(/₹/);
  return parseRupees((await fig.textContent()) ?? "");
};

test("settling from the dashboard reduces the outstanding total at once", async ({
  page,
}, info) => {
  const name = `Dash Debtor ${info.project.name}`;
  await login(page);

  // ₹60 of chips on credit for a new customer.
  await page.goto("/counter-sale/");
  for (let i = 0; i < 3; i++) await addProduct(page, "Chips");
  await page.getByPlaceholder("Name or phone, or leave empty").fill(name);
  await page.getByRole("button", { name: `Save "${name}" as a customer` }).click();
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("button", { name: "Clear customer" })).toBeVisible();
  await page.getByRole("button", { name: "All credit" }).click();
  await page.getByRole("button", { name: /Confirm sale · ₹60/ }).click();
  await expect(page.getByText(/^Saved/)).toBeVisible();

  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByTestId("hours-run")).toHaveText(/\d+ h \d+ m/);
  const before = await outstanding(page);
  const row = page.getByTestId("credit-row").filter({ hasText: name });
  await expect(row).toContainText("₹60");

  await row.getByRole("button", { name: `Settle ${name}` }).click();
  const settle = page.getByRole("dialog");
  await settle.getByRole("radio", { name: "Cash" }).click();
  await settle.getByRole("button", { name: /Record ₹60 received/ }).click();
  await expect(page.getByText(`Received. ${name} owes nothing now`)).toBeVisible();

  await expect(row).toHaveCount(0);
  await expect.poll(() => outstanding(page)).toBeCloseTo(before - 60, 2);

  // The day-closing screen counts the settlement as cash expected in the till.
  await page.getByRole("link", { name: "Day closing" }).first().click();
  await expect(page.getByRole("heading", { name: "Day closing" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "+ Cash credit settlements" })).toBeVisible();
});
