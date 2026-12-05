import { defineConfig, devices } from "@playwright/test";

const WEB = "http://localhost:3100";
const API = "http://localhost:4100";
const E2E_DB = process.env.E2E_DB_URL ?? "postgresql://snooker:snooker@localhost:5433/snooker_e2e";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: WEB, trace: "retain-on-failure" },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: [
    {
      // Fresh database + API on its own port.
      command: "pnpm exec tsx scripts/e2e-reset.ts && pnpm exec tsx src/server.ts",
      cwd: "../clubmgmtapis",
      url: `${API}/readyz`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: "test",
        PORT: "4100",
        DB_URL: E2E_DB,
        JWT_ACCESS_SECRET: "e2e-access-Kq8vN2xR7pL4mW9zT3bY6cH1fJ5gD0sA",
        JWT_REFRESH_SECRET: "e2e-refresh-Zt5nQ8wE2rU7iO4pA1sD6fG9hJ3kL0xC",
        WEB_ORIGINS: WEB,
        COOKIE_SECURE: "false",
        LOG_LEVEL: "warn",
      },
    },
    {
      // The real static export, served like Cloudflare Pages would.
      command: "pnpm exec next build && pnpm exec serve out -l 3100 --no-clipboard",
      url: `${WEB}/login/`,
      reuseExistingServer: false,
      timeout: 180_000,
      // No proxy here: the browser calls the API directly.
      env: { NEXT_PUBLIC_API_BASE_URL: API, API_PROXY_TARGET: "" },
    },
  ],
});
