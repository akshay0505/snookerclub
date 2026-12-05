import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    // Integration tests share one database, so files run one after another.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      DB_URL: process.env.TEST_DB_URL ?? "postgresql://snooker:snooker@localhost:5433/snooker_test",
      JWT_ACCESS_SECRET: "test-access-Kq8vN2xR7pL4mW9zT3bY6cH1fJ5gD0sA",
      JWT_REFRESH_SECRET: "test-refresh-Zt5nQ8wE2rU7iO4pA1sD6fG9hJ3kL0xC",
      WEB_ORIGINS: "http://localhost:3000",
      COOKIE_SECURE: "false",
      LOG_LEVEL: "silent",
      RATE_LIMIT_PER_MIN: "100000",
      RATE_LIMIT_IP_PER_MIN: "100000",
    },
  },
});
