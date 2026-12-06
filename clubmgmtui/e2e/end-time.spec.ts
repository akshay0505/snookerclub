import { expect, test, type Page } from "@playwright/test";
import { clubTimeAgo, parseRupees, startedMinutesAgo } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("close a game that ended earlier: only time up to the real end is charged", async ({
  page,
}, info) => {
  const table = info.project.name === "phone" ? "Table 3" : "Table 4"; // Medium, ₹200/h
  await login(page);

  // Played for an hour, but they actually finished 30 minutes ago (the internet was down).
  await page.getByRole("button", { name: `Start ${table}` }).click();
  await startedMinutesAgo(page.getByRole("dialog"), 60);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Start timer/ })
    .click();
  await expect(page.getByRole("heading", { name: new RegExp(`^${table}`) })).toBeVisible();

  await page.getByRole("button", { name: "Close & pay" }).click();
  const pay = page.getByRole("dialog");
  const confirm = pay.getByRole("button", { name: /Confirm payment · ₹/ });
  await expect(confirm).toContainText("₹200");

  await pay.getByText("Game ended earlier?").click();
  await pay.getByLabel("Ended at").fill(clubTimeAgo(30));
  await expect(pay.getByText(/30 min ago/)).toBeVisible();
  await expect(confirm).toContainText("₹100");

  // A reason is needed before it can be paid.
  await pay.getByRole("button", { name: "All cash" }).click();
  await expect(confirm).toBeDisabled();
  await pay.getByLabel("Why is the end time changed?").fill("Internet was down");
  await expect(confirm).toBeEnabled();
  expect(parseRupees((await confirm.textContent())!)).toBe(100);
  await confirm.click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
});
