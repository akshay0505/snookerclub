import { expect, test, type Page } from "@playwright/test";
import { addProduct } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("count stock, buy boxes, adjust, read the history, and see availability while selling", async ({
  page,
}, info) => {
  // Separate products per project so the phone and desktop runs do not interfere.
  const product = info.project.name === "phone" ? "Lemon soda 250 ml" : "Energy drink";
  await login(page);

  // 1. Stock count. Earlier tests may already have sold this product, in which case the
  //    screen asks for a reason before replacing the history: both paths end at 10.
  await page.goto("/admin/inventory/opening/");
  await page.getByLabel(`Counted ${product}`).fill("10");
  await page.getByRole("button", { name: /Save 1 count/ }).click();
  const reason = page.getByLabel("Reason");
  if (await reason.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await reason.fill("E2E recount");
    await page.getByRole("button", { name: "Replace stock with these counts" }).click();
  }
  await expect(page).toHaveURL(/\/admin\/inventory\/$/);

  // 2. Purchase two boxes (units per box is 1 for seeded products): 10 → 12.
  await page.getByRole("button", { name: `Purchase ${product}` }).click();
  const purchase = page.getByRole("dialog");
  await purchase.getByLabel("Boxes").fill("2");
  await purchase.getByLabel("Cost per box").fill("30");
  await expect(purchase.getByRole("status")).toContainText("2 boxes × 1 = 2 units");
  await purchase.getByRole("button", { name: "Add 2 units" }).click();
  await expect(page.getByText(`${product}: 2 added, 12 in stock now`)).toBeVisible();

  // 3. Adjust: one damaged, 12 → 11.
  await page.getByRole("button", { name: `Adjust ${product}` }).click();
  const adjust = page.getByRole("dialog");
  await adjust.getByLabel("Units").fill("1");
  await adjust.getByRole("button", { name: "Damaged" }).click();
  await expect(adjust.getByRole("status")).toContainText("12 → 11");
  await adjust.getByRole("button", { name: "Save adjustment" }).click();
  await expect(page.getByText(`${product}: 11 in stock now`)).toBeVisible();

  // 4. History, newest first, with who and a running balance.
  await page.getByRole("link", { name: `History of ${product}` }).click();
  await expect(page.getByRole("heading", { name: product })).toBeVisible();
  const entries = page.getByRole("main").getByRole("listitem");
  await expect(entries.nth(0)).toContainText("Adjustment · Damaged");
  await expect(entries.nth(0)).toContainText("→ 11");
  await expect(entries.nth(1)).toContainText("Purchase");
  await expect(entries.nth(1)).toContainText("→ 12");

  // 5. Selling shows the live count and takes one off.
  await page.goto("/counter-sale/");
  const search = page.getByRole("searchbox", { name: "Search products" });
  await search.fill(product);
  await expect(page.getByRole("list", { name: "Search results" })).toContainText("11 left");
  await addProduct(page, product);
  await page.getByRole("button", { name: "All cash" }).click();
  await page.getByRole("button", { name: /Confirm sale/ }).click();
  await expect(page.getByText(/^Saved/)).toBeVisible();
  await search.fill(product);
  await expect(page.getByRole("list", { name: "Search results" })).toContainText("10 left");
});
