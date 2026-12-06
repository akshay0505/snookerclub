import { expect, test, type Page } from "@playwright/test";
import { addProduct, parseRupees } from "./helpers";

async function login(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill("e2e-admin");
  await page.getByLabel("Password").fill("Green-Baize-147");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
}

test("search products, keep a counter sale open as a tab, then move it to a table bill", async ({
  page,
}, info) => {
  const customer = `Meera ${info.project.name}`;
  const table = info.project.name === "phone" ? "Table 3" : "Table 4";
  await login(page);

  // 1. Only cigarettes are buttons; everything else comes from search. Enter adds the top match.
  await page.goto("/counter-sale/");
  await expect(page.getByRole("button", { name: /^Cigarette \(single\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Chips/ })).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Search products" });
  await search.fill("chip");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("button")).toHaveCount(1);
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: "One more Chips" })).toBeVisible();

  // 2. Keep the cart open as a tab instead of paying.
  await page.getByRole("button", { name: /Keep open as a tab/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Name or phone, or leave empty").fill(customer);
  await dialog.getByRole("button", { name: /Open tab with 1 item/ }).click();
  await expect(page.getByRole("button", { name: "One more Chips" })).toHaveCount(0);
  const tabCard = page.getByRole("link", { name: new RegExp(customer) });
  await expect(tabCard).toContainText("₹20");

  // Add more to the tab later, using search on the tab screen.
  await tabCard.click();
  await expect(page.getByRole("heading", { name: `${customer}'s tab` })).toBeVisible();
  await addProduct(page, "cola 250", /^Cola 250 ml/);
  await expect(page.getByText("₹60", { exact: true })).toBeVisible();

  // 3. The customer decides to play: start a table, then move the tab onto it.
  await page.goto("/");
  await page.getByRole("button", { name: `Start ${table}` }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Start timer/ })
    .click();
  await expect(page.getByRole("heading", { name: new RegExp(`^${table}`) })).toBeVisible();

  await page.goto("/counter-sale/");
  await page.getByRole("link", { name: new RegExp(customer) }).click();
  await page.getByRole("button", { name: "Move to table" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp(`^${table}`) })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Move items" }).click();

  // Now on the session: both items, marked as from the tab, and the session took the tab's name.
  await expect(page.getByRole("heading", { name: `${table} · ${customer}` })).toBeVisible();
  await expect(page.getByText("from counter tab")).toHaveCount(2);

  // One combined bill: the table charge plus the ₹60 from the tab.
  await page.getByRole("button", { name: "Close & pay" }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: /Confirm payment · ₹/ });
  expect(parseRupees((await confirm.textContent())!)).toBeGreaterThan(60);
  await page.getByRole("dialog").getByRole("button", { name: "All cash" }).click();
  await confirm.click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
  await expect(page.getByText("Chips")).toBeVisible();
  await expect(page.getByText("Cola 250 ml")).toBeVisible();

  // The tab is gone from the open list.
  await page.goto("/counter-sale/");
  await expect(page.getByRole("link", { name: new RegExp(customer) })).toHaveCount(0);
});

test("several open tabs at once, each paid separately", async ({ page }, info) => {
  await login(page);
  for (const who of ["Dev", "Asha"]) {
    await page.goto("/counter-sale/");
    await page.getByRole("button", { name: "New tab" }).click();
    await page
      .getByRole("dialog")
      .getByPlaceholder("Name or phone, or leave empty")
      .fill(`${who} ${info.project.name}`);
    await page.getByRole("dialog").getByRole("button", { name: "Open tab" }).click();
    await expect(
      page.getByRole("heading", { name: `${who} ${info.project.name}'s tab` }),
    ).toBeVisible();
    await addProduct(page, "Water 1 L");
    await expect(page.getByRole("button", { name: "Remove Water 1 L" })).toBeVisible();
  }
  await page.goto("/counter-sale/");
  await expect(
    page.getByRole("link", { name: new RegExp(`Dev ${info.project.name}`) }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: new RegExp(`Asha ${info.project.name}`) }),
  ).toBeVisible();

  await page.getByRole("link", { name: new RegExp(`Asha ${info.project.name}`) }).click();
  await page.getByRole("button", { name: "Pay now" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "All UPI" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Confirm payment · ₹20/ })
    .click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);

  await page.goto("/counter-sale/");
  await expect(
    page.getByRole("link", { name: new RegExp(`Asha ${info.project.name}`) }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: new RegExp(`Dev ${info.project.name}`) }),
  ).toBeVisible();

  // Dev's tab was opened with just a name: save Dev as a customer while paying, then credit.
  const dev = `Dev ${info.project.name}`;
  await page.getByRole("link", { name: new RegExp(dev) }).click();
  await page.getByRole("button", { name: "Pay now" }).click();
  const pay = page.getByRole("dialog");
  await expect(pay.getByRole("button", { name: "All credit" })).toHaveCount(0);
  await pay.getByRole("button", { name: `Save "${dev}" as a customer` }).click();
  await pay.getByRole("button", { name: "Save customer" }).click();
  await pay.getByRole("button", { name: "All credit" }).click();
  await pay.getByRole("button", { name: /Confirm payment · ₹20/ }).click();
  await expect(page).toHaveURL(/\/bills\/view\/\?id=/);
  await expect(page.getByText(/credit\W*₹\s*20/i)).toBeVisible();
});

test("cigarettes are one tap; a search result adds on selection", async ({ page }) => {
  await login(page);
  await page.goto("/counter-sale/");
  await page.getByRole("button", { name: /^Cigarette \(single\)/ }).click();
  await expect(page.getByRole("button", { name: "One more Cigarette (single)" })).toBeVisible();
  await addProduct(page, "lemon", /^Lemon soda/);
  await expect(page.getByRole("button", { name: "One more Lemon soda 250 ml" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search products" }).fill("zzz");
  await expect(page.getByText('No product matches "zzz"')).toBeVisible();
});

test("a category can be collapsed with its chevron, and stays collapsed after reload", async ({
  page,
}) => {
  await login(page);
  await page.goto("/counter-sale/");
  const toggle = page.getByRole("button", { name: /^Cigarettes/ });
  const single = page
    .getByRole("region", { name: "Cigarettes" })
    .getByRole("button", { name: /^Cigarette \(single\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(single).toBeVisible();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(single).toBeHidden();

  // Remembered on reload and on other screens that show products.
  await page.reload();
  await expect(page.getByRole("button", { name: /^Cigarettes/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(single).toBeHidden();
  // Search still finds collapsed products.
  await page.getByRole("searchbox", { name: "Search products" }).fill("cig single");
  await expect(page.getByRole("list", { name: "Search results" }).getByRole("button")).toHaveCount(
    1,
  );

  await page.getByRole("button", { name: /^Cigarettes/ }).click();
  await expect(single).toBeVisible();
});
