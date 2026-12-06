import { expect, test, type Page } from "@playwright/test";
import { addProduct } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("sell on credit to a saved customer, then settle part of it", async ({ page }, info) => {
  const name = `Credit Kumar ${info.project.name}`;
  const phone = info.project.name === "phone" ? "9811100001" : "9811100002";
  await login(page);

  // Counter sale of two chips (₹40). A typed walk-in name does not offer credit.
  await page.goto("/counter-sale/");
  await addProduct(page, "Chips");
  await addProduct(page, "Chips");
  const picker = page.getByPlaceholder("Name or phone, or leave empty");
  await picker.fill(name);
  await expect(page.getByLabel("Credit", { exact: true })).toHaveCount(0);

  // Save them as a customer: now credit is offered, with their position.
  await page.getByRole("button", { name: `Save "${name}" as a customer` }).click();
  await page.getByLabel("Phone (optional)").fill(phone);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("button", { name: "Clear customer" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText(`${name} owes ₹0 · no credit limit`);
  await page.getByRole("button", { name: "All credit" }).click();
  await page.getByRole("button", { name: /Confirm sale · ₹40/ }).click();
  await expect(page.getByText(/^Saved/)).toBeVisible();

  // They show up as owing ₹40.
  await page.goto("/customers/");
  await page.getByRole("tab", { name: "Owes money" }).click();
  const row = page
    .getByRole("region", { name: "Customer list" })
    .getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText("₹40");
  await row.click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  // Settle half in cash.
  await page.getByRole("button", { name: "Settle" }).click();
  const settle = page.getByRole("dialog");
  await settle.getByRole("button", { name: "Half" }).click();
  await settle.getByRole("radio", { name: "Cash" }).click();
  await settle.getByRole("button", { name: /Record ₹20 received/ }).click();
  await expect(page.getByText(`Received. ${name} still owes ₹20`)).toBeVisible();

  const history = page.getByRole("region", { name: "Credit history" }).getByRole("listitem");
  await expect(history.nth(0)).toContainText("Payment received · CASH");
  await expect(history.nth(0)).toContainText("due ₹20");
  await expect(history.nth(1)).toContainText("Bill on credit");
  await expect(history.nth(1)).toContainText("due ₹40");

  // Creating the same name again warns and offers the existing customer.
  await page.goto("/counter-sale/");
  await addProduct(page, "Chips");
  await page.getByPlaceholder("Name or phone, or leave empty").fill(name.toLowerCase());
  await page.getByRole("button", { name: /as a customer/ }).click();
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("A customer with a similar name already exists")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`Use ${name}`) }).click();
  await expect(page.getByRole("note")).toContainText(`${name} owes ₹20`);
});
