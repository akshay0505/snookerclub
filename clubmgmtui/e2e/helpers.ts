import { expect, type Page } from "@playwright/test";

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
