import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("add a customer from the Customers page; a similar name warns first", async ({
  page,
}, info) => {
  const name = `Neha New ${info.project.name}`;
  const phone = info.project.name === "phone" ? "9822200001" : "9822200002";
  await login(page);

  // The search text carries into the form.
  await page.goto("/customers/");
  await page.getByLabel("Search customers").fill(name);
  await expect(page.getByText(`Nobody matches "${name}"`)).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("Name")).toHaveValue(name);
  await form.getByLabel("Phone (optional)").fill(phone);
  await form.getByLabel("Notes (optional)").fill("Plays weekends");
  await form.getByRole("button", { name: "Save customer" }).click();

  // Their page opens.
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText(`${phone} · Plays weekends`)).toBeVisible();

  // The same phone is refused; a similar name offers the existing customer.
  await page.goto("/customers/");
  await page.getByRole("button", { name: "New customer" }).click();
  const again = page.getByRole("dialog");
  await again.getByLabel("Name").fill("Someone Else");
  await again.getByLabel("Phone (optional)").fill(phone);
  await again.getByRole("button", { name: "Save customer" }).click();
  await expect(again.getByRole("alert")).toContainText(`This phone number belongs to ${name}`);

  await again.getByLabel("Phone (optional)").fill("");
  await again.getByLabel("Name").fill(name.toLowerCase());
  await again.getByRole("button", { name: "Save customer" }).click();
  await expect(again.getByRole("alert")).toContainText("similar name already exists");
  await again.getByRole("link", { name: new RegExp(`Open ${name}`) }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
});
