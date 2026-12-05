import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../../src/config.js";

const good = {
  DB_URL: "postgresql://u:p@localhost:5432/db",
  JWT_ACCESS_SECRET: "Kq8vN2xR7pL4mW9zT3bY6cH1fJ5gD0sA",
  JWT_REFRESH_SECRET: "Zt5nQ8wE2rU7iO4pA1sD6fG9hJ3kL0xC",
  WEB_ORIGINS: "http://localhost:3000",
};

describe("config", () => {
  it("accepts a valid environment and applies defaults", () => {
    const c = loadConfig(good);
    expect(c.PORT).toBe(4000);
    expect(c.COOKIE_SECURE).toBe(true);
    expect(c.WEB_ORIGINS).toEqual(["http://localhost:3000"]);
  });

  it("fails fast on missing or weak secrets", () => {
    expect(() => loadConfig({ ...good, JWT_ACCESS_SECRET: undefined })).toThrow(ConfigError);
    expect(() => loadConfig({ ...good, JWT_ACCESS_SECRET: "short" })).toThrow(/at least 32/);
    expect(() => loadConfig({ ...good, JWT_ACCESS_SECRET: "changeme".repeat(5) })).toThrow(/weak/);
    expect(() => loadConfig({ ...good, JWT_REFRESH_SECRET: good.JWT_ACCESS_SECRET })).toThrow(
      /different/,
    );
  });

  it("cross-site cookies (SameSite=None) are allowed only with Secure", () => {
    expect(loadConfig(good).COOKIE_SAMESITE).toBe("lax");
    expect(loadConfig({ ...good, COOKIE_SAMESITE: "none" }).COOKIE_SAMESITE).toBe("none");
    expect(() => loadConfig({ ...good, COOKIE_SAMESITE: "none", COOKIE_SECURE: "false" })).toThrow(
      /COOKIE_SAMESITE/,
    );
    expect(() => loadConfig({ ...good, COOKIE_SAMESITE: "strict" })).toThrow(ConfigError);
  });

  it("refuses wildcard origins and insecure production settings", () => {
    expect(() => loadConfig({ ...good, WEB_ORIGINS: "*" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...good, NODE_ENV: "production", COOKIE_SECURE: "false" })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() =>
      loadConfig({ ...good, NODE_ENV: "production", WEB_ORIGINS: "http://app.example.in" }),
    ).toThrow(/https/);
  });
});
