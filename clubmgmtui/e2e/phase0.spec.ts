import { expect, test, type Page } from "@playwright/test";

const ADMIN = { username: "e2e-admin", password: "Green-Baize-147" };

async function login(page: Page, username: string, password: string) {
  await page.goto("/login/");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login\/$/);
}

test("admin creates a worker; worker has no admin access; logout works", async ({
  page,
}, testInfo) => {
  const worker = `ravi-${testInfo.project.name}`;
  const workerPassword = "Pink-Ball-Six-6";

  // Admin logs in and the session survives a reload.
  await login(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();

  // Admin adds a worker (Users sits under "More" on phones).
  await page.goto("/users/");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  await page.getByRole("button", { name: "Add user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Ravi Kumar");
  await dialog.getByLabel("Username").fill(worker);
  const temp = await dialog.getByLabel("Temporary password").inputValue();
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(dialog.getByRole("heading", { name: "User added" })).toBeVisible();
  await expect(dialog.getByText(`Password: ${temp}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(`@${worker}`).filter({ visible: true })).toBeVisible();

  // The audit log records it.
  await page.goto("/audit-log/");
  await expect(page.getByText("Created user").first()).toBeVisible();
  await logout(page);

  // Worker logs in with the temporary password and must change it.
  await login(page, worker, temp);
  await expect(page).toHaveURL(/\/change-password\/$/);
  await page.getByLabel("Temporary password").fill(temp);
  await page.getByLabel("New password", { exact: true }).fill(workerPassword);
  await page.getByLabel("Confirm new password").fill(workerPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();

  // No admin menu, and typing an admin URL shows 403.
  await expect(page.getByRole("link", { name: "Bills" })).toBeVisible();
  for (const name of ["Users", "Settings", "Prices", "Products", "More"]) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  }
  for (const path of [
    "/users/",
    "/audit-log/",
    "/settings/",
    "/admin/prices/",
    "/admin/tables/",
    "/admin/products/",
  ]) {
    await page.goto(path);
    await expect(page.getByText("You do not have access to this page")).toBeVisible();
  }

  // Logout works, and the app then sends you back to login.
  await page.goto("/");
  await logout(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login\/\?next=%2F$/);
});

test("wrong password shows a clear error", async ({ page }) => {
  await login(page, ADMIN.username, "Wrong-Pass-99");
  await expect(page.getByText("Wrong username or password")).toBeVisible();
});

test("unknown pages show 404", async ({ page }) => {
  const res = await page.goto("/no-such-page/");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
