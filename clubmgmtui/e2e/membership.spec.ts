import { expect, test, type Page } from "@playwright/test";
import { addProduct, startedMinutesAgo } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("buy membership minutes; the loser is switched in and uses them at close, rest in cash", async ({
  page,
}, info) => {
  const plan = `Gold ${info.project.name}`;
  const name = `Member Mehta ${info.project.name}`;
  const table = info.project.name === "phone" ? "Table 3" : "Table 4";
  await login(page);

  // 1. Admin adds a plan: ₹1,000 for 30 minutes on Medium tables, valid 30 days.
  await page.goto("/admin/plans/");
  await page.getByRole("button", { name: "New plan" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name").fill(plan);
  await form.getByLabel("Price").fill("1000");
  await form.getByLabel("Minutes to play").fill("30");
  await form.getByLabel("Valid days").fill("30");
  await form.getByLabel("Minutes are for").selectOption({ label: "Medium" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(plan)).toBeVisible();
  await expect(page.getByText("₹1,000 · 30 min on Medium · valid 30 days").first()).toBeVisible();

  // 2. Save the customer (from the counter's picker), then sell them the plan.
  await page.goto("/counter-sale/");
  await addProduct(page, "Chips");
  await page.getByPlaceholder("Name or phone, or leave empty").fill(name);
  await page.getByRole("button", { name: `Save "${name}" as a customer` }).click();
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("button", { name: "Clear customer" })).toBeVisible();
  // Counter sales never offer membership: only cash, UPI and credit.
  await expect(page.getByLabel("From wallet")).toHaveCount(0);

  await page.goto("/customers/");
  await page.getByLabel("Search customers").fill(name);
  await page
    .getByRole("region", { name: "Customer list" })
    .getByRole("link", { name: new RegExp(name) })
    .click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.getByRole("button", { name: "Recharge minutes" }).click();
  const recharge = page.getByRole("dialog");
  await recharge.getByRole("radio", { name: new RegExp(plan) }).click();
  await recharge.getByRole("radio", { name: "Cash" }).click();
  await expect(recharge.getByRole("note")).toContainText("gets 30 min to play on Medium");
  await recharge.getByRole("button", { name: "Recharge ₹1,000" }).click();
  await expect(page.getByText(`Recharged. ${name} got 30 min`)).toBeVisible();
  await expect(page.getByTestId("membership-minutes")).toHaveText("30 min");

  // 3. An hour on a Medium table (₹200/h), started for the winner.
  await page.goto("/");
  await page.getByRole("button", { name: `Start ${table}` }).click();
  const start = page.getByRole("dialog");
  await start.getByPlaceholder("Name or phone, or leave empty").fill("Winner Walk-in");
  await startedMinutesAgo(start, 60);
  await start.getByRole("button", { name: /Start timer/ }).click();
  await expect(page.getByRole("heading", { name: new RegExp(`^${table}`) })).toBeVisible();

  // The loser pays: switch the table to the member before closing.
  await expect(page.getByRole("heading", { name: new RegExp("Winner Walk-in") })).toBeVisible();
  await page.getByRole("button", { name: "Change customer" }).click();
  const who = page.getByRole("dialog");
  await who.getByPlaceholder("Name or phone, or leave empty").fill(name);
  await who
    .getByRole("list", { name: "Matching customers" })
    .getByRole("button", { name: new RegExp(name) })
    .click();
  await who.getByRole("button", { name: `${name} pays` }).click();
  await expect(page.getByRole("heading", { name: new RegExp(name) })).toBeVisible();

  // 4. Close: the membership is offered but off. Switched on, 30 of the 60 minutes are covered.
  await page.getByRole("button", { name: "Close & pay" }).click();
  const pay = page.getByRole("dialog");
  const use = pay.getByRole("switch", { name: "Use membership" });
  await expect(use).not.toBeChecked();
  await expect(pay.getByRole("button", { name: /Confirm payment · ₹200/ })).toBeVisible();
  await use.click();
  await expect(pay.getByText("Membership: 30 min")).toBeVisible();
  await pay.getByRole("button", { name: "All cash" }).click();
  await pay.getByRole("button", { name: /Confirm payment · ₹100/ }).click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);

  // 5. The minutes are used up, and the history shows where.
  await page.goto("/customers/");
  await page.getByLabel("Search customers").fill(name);
  await page
    .getByRole("region", { name: "Customer list" })
    .getByRole("link", { name: new RegExp(name) })
    .click();
  await expect(page.getByTestId("membership-minutes")).toHaveText("0 min");
  const history = page.getByRole("region", { name: "Membership history" }).getByRole("listitem");
  await expect(history.nth(0)).toContainText("Played");
  await expect(history.nth(1)).toContainText("Recharged");

  // Switch the plan off so it does not show for the other project's run.
  await page.goto("/admin/plans/");
  await page.getByRole("switch", { name: `${plan} on or off` }).click();
  await expect(page.getByRole("switch", { name: `${plan} on or off` })).not.toBeChecked();
});
