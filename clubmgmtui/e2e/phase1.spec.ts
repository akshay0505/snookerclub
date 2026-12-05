import { expect, test, type Page } from "@playwright/test";
import { addProduct, parseRupees } from "./helpers";

const ADMIN = { username: "e2e-admin", password: "Green-Baize-147" };

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("run a table: start, add items, pause, resume, close with a split payment, see it in today's bills", async ({
  page,
}, info) => {
  // Each project uses its own table so the phone and desktop runs do not collide.
  const table = info.project.name === "phone" ? "Table 1" : "Table 2";
  await login(page);

  await page.getByRole("button", { name: `Start ${table}` }).click();
  const start = page.getByRole("dialog");
  await start.getByPlaceholder("Name or phone, or leave empty").fill("Arjun");
  await start.getByRole("button", { name: /Start timer/ }).click();

  await expect(page).toHaveURL(/\/sessions\/view\/\?id=/);
  await expect(page.getByRole("heading", { name: `${table} · Arjun` })).toBeVisible();
  await expect(page.getByText("Playing")).toBeVisible();

  // Two waters and a cola: ₹20 + ₹20 + ₹40.
  await addProduct(page, "Water 1 L");
  await expect(page.getByText("Added Water 1 L").first()).toBeVisible();
  await addProduct(page, "Water 1 L");
  await addProduct(page, "Cola 250 ml");
  await expect(page.getByRole("button", { name: /Remove Cola 250 ml/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Remove Water 1 L/ })).toHaveCount(2);

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText("Playing")).toBeVisible();

  // The table part depends on the seeded rate and rounding, so read the total from the bill:
  // it is the table charge plus ₹80 of items. Pay ₹30 by UPI and the rest in cash.
  await page.getByRole("button", { name: "Close & pay" }).click();
  const pay = page.getByRole("dialog");
  const confirm = pay.getByRole("button", { name: /Confirm payment · ₹/ });
  const total = parseRupees((await confirm.textContent())!);
  expect(total).toBeGreaterThan(80);
  await pay.getByLabel("Cash").fill(String(total - 30));
  await expect(pay.getByRole("status")).toContainText("Remaining");
  await pay.getByLabel("UPI", { exact: true }).fill("30");
  await expect(pay.getByRole("status")).toContainText("Fully paid");
  await pay.getByRole("button", { name: /Confirm payment/ }).click();

  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
  const billNumber = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  expect(billNumber).toMatch(/^SC-\d{5}$/);
  await expect(page.getByText("CASH")).toBeVisible();
  await expect(page.getByText("UPI", { exact: true })).toBeVisible();

  await page.goto("/bills/");
  await expect(page.getByText(billNumber)).toBeVisible();

  // The table is free again on the board.
  await page.goto("/");
  await expect(page.getByRole("button", { name: `Start ${table}` })).toBeVisible();
});

test("counter sale with no table session", async ({ page }) => {
  await login(page);
  await page.goto("/counter-sale/");
  await addProduct(page, "Chips");
  await addProduct(page, "Chips");
  await expect(page.getByText("₹40", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "All UPI" }).click();
  await page.getByRole("button", { name: /Confirm sale/ }).click();
  await expect(page.getByText(/^Saved/)).toBeVisible();
  await page.getByRole("link", { name: "View bill" }).click();
  await expect(page.getByText("Counter sale")).toBeVisible();
});
