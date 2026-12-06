import { expect, test, type Locator, type Page } from "@playwright/test";

/** Adds a product the way staff do: search, then tap the result. */
export async function addProduct(
  page: Page,
  search: string,
  name: string | RegExp = new RegExp(`^${search}`),
) {
  const box = page.getByRole("searchbox", { name: "Search products" });
  await box.fill(search);
  await page
    .getByRole("list", { name: "Search results" })
    .getByRole("button", { name })
    .first()
    .click();
  await expect(box).toHaveValue("");
}

/** "Confirm payment · ₹1,063.33" → 1063.33 */
export function parseRupees(text: string) {
  const m = /₹([\d,]+(?:\.\d{1,2})?)/.exec(text);
  if (!m) throw new Error(`No rupee amount in "${text}"`);
  return Number(m[1]!.replace(/,/g, ""));
}

/**
 * Sets the Start dialog's "Started at" to `minutes` ago, club time (Asia/Kolkata in e2e).
 * Minute precision: the game is then `minutes` whole minutes old plus the current seconds.
 */
export async function startedMinutesAgo(dialog: Locator, minutes: number) {
  // Pick early in a minute, so the game cannot tick into the next minute before it is closed.
  // That wait can take up to 30 s, so give the test that much more time.
  test.info().setTimeout(test.info().timeout + 31_000);
  while (new Date().getSeconds() > 30) await dialog.page().waitForTimeout(1000);
  await dialog.getByLabel("Started at").fill(clubTimeAgo(minutes));
}

/** The club clock (Asia/Kolkata in e2e) `minutes` ago, as "HH:MM" for a time input. */
export function clubTimeAgo(minutes: number) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(Date.now() - minutes * 60_000));
}
