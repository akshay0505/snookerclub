import { expect, test, type Page } from "@playwright/test";
import { addProduct } from "./helpers";

const LONG =
  "Wanted to edit some time on this bill because the customer said they had played less than the board showed today";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

async function noSidewaysScroll(page: Page, where: string) {
  await page.waitForLoadState("networkidle");
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${where} is ${scroll}px wide on a ${client}px screen`).toBeLessThanOrEqual(
    client,
  );
}

test("no screen is wider than the phone, even with long text", async ({ page }, info) => {
  const name = `Arpit ${info.project.name} with a rather long family name for testing`;
  await login(page);

  // Data with long text: a credit bill reopened with a long reason.
  await page.goto("/counter-sale/");
  await addProduct(page, "Chips");
  await page.getByPlaceholder("Name or phone, or leave empty").fill(name);
  await page.getByRole("button", { name: /as a customer/ }).click();
  await page.getByRole("button", { name: "Save customer" }).click();
  await page.getByRole("button", { name: "All credit" }).click();
  await page.getByRole("button", { name: /Confirm sale/ }).click();
  await page.getByRole("link", { name: "View bill" }).click();
  const billUrl = page.url();
  await page.getByRole("button", { name: "Reopen bill" }).click();
  await page.getByLabel("Reason").fill(LONG);
  await page.getByRole("button", { name: "Reopen bill" }).last().click();
  await page.goto("/customers/");
  await page
    .getByRole("region", { name: "Customer list" })
    .getByRole("link", { name: new RegExp(name.slice(0, 12)) })
    .click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await noSidewaysScroll(page, "customer page");

  const pages = [
    "/",
    "/counter-sale/",
    "/bills/",
    billUrl.replace(/^https?:\/\/[^/]+/, ""),
    "/customers/",
    "/customers/import/",
    "/admin/inventory/",
    "/admin/inventory/opening/",
    "/admin/products/",
    "/admin/prices/",
    "/admin/tables/",
    "/admin/discounts/",
    "/admin/discounts/simulate/",
    "/users/",
    "/audit-log/",
    "/settings/",
    "/more/",
  ];
  for (const path of pages) {
    await page.goto(path);
    await noSidewaysScroll(page, path);
  }
});
