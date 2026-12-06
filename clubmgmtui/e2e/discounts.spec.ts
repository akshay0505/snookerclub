import { expect, test, type Page } from "@playwright/test";
import { startedMinutesAgo } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

/** Club-local HH:MM (India), shifted by `minutes`. */
function istTime(minutes: number) {
  const d = new Date(Date.now() + minutes * 60_000);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}

test("admin creates an offer; the board tags the table; the bill shows the discount line", async ({
  page,
}, info) => {
  // Typed in lower case; saved and shown in capitals.
  const typed = `e2e offer ${info.project.name}`;
  const offer = typed.toUpperCase();
  const table = info.project.name === "phone" ? "Table 1" : "Table 2";
  await login(page);

  // 1. Create the rule: 20% off one table, every day, from an hour ago to two hours from now.
  await page.goto("/admin/discounts/");
  await page.getByRole("button", { name: "New discount" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name").fill(typed);
  await expect(form.getByLabel("Name")).toHaveValue(offer);
  await form.getByLabel("Percent").fill("20");
  await form.getByLabel("Applies to").selectOption("table");
  await form.getByLabel("Table", { exact: true }).selectOption({ label: table });
  await form.getByRole("button", { name: "Every day" }).click();
  // New rules start as "All day"; this one uses set hours.
  await expect(form.getByRole("status", { name: "Rule summary" })).toContainText(
    "Every day, all day",
  );
  await form.getByRole("radio", { name: "Set hours" }).click();
  await form.getByLabel("Starts at").fill(istTime(-60));
  await form.getByLabel("Ends at").fill(istTime(120));
  await expect(form.getByRole("status", { name: "Rule summary" })).toContainText(`Every day`);
  await expect(form.getByRole("status", { name: "Rule summary" })).toContainText(
    `${table}, 20% off`,
  );
  await form.getByRole("button", { name: "Save discount" }).click();
  await expect(page.getByText(offer)).toBeVisible();

  // 2. The board tags the table while the offer runs.
  await page.goto("/");
  const card = page.getByRole("button", { name: `Start ${table}` }).locator("..");
  await expect(card.getByLabel("Offers running now")).toContainText(offer);

  // 3. Start, close: the bill has a separate discount line naming the offer.
  await page.getByRole("button", { name: `Start ${table}` }).click();
  await startedMinutesAgo(page.getByRole("dialog"), 30);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Start timer/ })
    .click();
  await expect(page.getByRole("heading", { name: new RegExp(`^${table}`) })).toBeVisible();
  await page.getByRole("button", { name: "Close & pay" }).click();
  const pay = page.getByRole("dialog");
  await expect(pay.getByText(new RegExp(`^${offer}: \\d+ min$`))).toBeVisible();
  await pay.getByRole("button", { name: "All cash" }).click();
  await pay.getByRole("button", { name: /Confirm payment/ }).click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
  await expect(page.getByText(new RegExp(`^${offer}: \\d+ min$`))).toBeVisible();

  // 4. The simulator shows the same offer, with and without.
  await page.goto("/admin/discounts/simulate/");
  await page.getByLabel("Table", { exact: true }).selectOption({ label: `${table} (Royal)` });
  await page.getByLabel("Start").fill(istTime(-30));
  await page.getByLabel("End").fill(istTime(30));
  await page.getByRole("button", { name: "Simulate" }).click();
  await expect(page.getByRole("region", { name: "With offers" })).toContainText(offer);
  await expect(page.getByRole("region", { name: "Without offers" })).not.toContainText(offer);

  // Switch it off again so the other tests see plain prices.
  await page.goto("/admin/discounts/");
  await page.getByRole("switch", { name: `${offer} on or off` }).click();
  await expect(page.getByRole("switch", { name: `${offer} on or off` })).not.toBeChecked();
});
