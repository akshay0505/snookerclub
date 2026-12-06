import { expect, test, type Page } from "@playwright/test";
import { addProduct } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("stop a game for now, free the table, play again on other tables and pay once", async ({
  page,
}, info) => {
  const name = `Kabir ${info.project.name}`;
  const [first, second] =
    info.project.name === "phone" ? ["Table 1", "Table 3"] : ["Table 2", "Table 4"];
  await login(page);

  await page.getByRole("button", { name: `Start ${first}` }).click();
  const start = page.getByRole("dialog");
  await start.getByPlaceholder("Name or phone, or leave empty").fill(name);
  await start.getByRole("button", { name: /Start timer/ }).click();
  await expect(page.getByRole("heading", { name: `${first} · ${name}` })).toBeVisible();
  await addProduct(page, "Water 1 L");
  await expect(page.getByRole("button", { name: /Remove Water 1 L/ })).toBeVisible();

  // Removing needs no confirm; Undo puts the item back.
  await page.getByRole("button", { name: "Remove Water 1 L" }).click();
  await expect(page.getByText("Removed Water 1 L")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Water 1 L" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Remove Water 1 L" })).toBeVisible();

  // Stop for now: back on the board, the table is free and the game waits to be paid.
  await page.getByRole("button", { name: "Stop for now" }).click();
  await expect(page.getByText(`${first} is free. ${name} pays later`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Start ${first}` })).toBeVisible();
  // The Sessions table lists the stopped game with its items, unpaid.
  const sessions = page.getByRole("region", { name: "Sessions" });
  const row = sessions.getByRole("row").filter({ hasText: name });
  await expect(row.getByRole("cell", { name: "Stopped", exact: true })).toBeVisible();
  // The items total opens the list of what was bought.
  const items = row.getByRole("button", { name: /^Items: Water 1 L × 1/ });
  // On a phone the table scrolls sideways under a fixed name column: bring the amount to the middle.
  await items.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
  await items.click();
  await expect(page.getByRole("list", { name: "Items" })).toContainText("Water 1 L × 1₹20");
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Not paid yet");

  // They come back: carry the game on from another table's Start dialog.
  await page.getByRole("button", { name: `Start ${second}` }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: `Carry on ${name}'s game` })
    .click();
  await expect(page.getByRole("heading", { name: `${second} · ${name}` })).toBeVisible();
  await expect(page.getByText("Playing")).toBeVisible();

  // Stop again, then carry on from the game's own screen with Play again.
  await page.getByRole("button", { name: "Stop for now" }).click();
  await row.getByRole("link", { name }).click();
  await expect(page.getByText("Stopped · pays later")).toBeVisible();
  await page.getByRole("button", { name: "Play again" }).click();
  const again = page.getByRole("dialog");
  await again.getByRole("button", { name: new RegExp(`^${first}`) }).click();
  await again.getByRole("button", { name: "Start timer" }).click();
  await expect(page.getByRole("heading", { name: `${first} · ${name}` })).toBeVisible();

  // One bill for all three stretches and the water.
  await page.getByRole("button", { name: "Close & pay" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "All cash" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Confirm payment · ₹/ })
    .click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
  await expect(page.getByText("Water 1 L", { exact: true })).toBeVisible();

  // Paid now: the row shows the bill, cash, and no "not paid" note.
  await page.goto("/");
  await expect(row).toContainText("Cash");
  await expect(row).not.toContainText("Not paid yet");
  await expect(row.getByRole("cell", { name: "Paid", exact: true })).toBeVisible();
  await expect(row).toContainText(first);
  await expect(row).toContainText(second);
});
