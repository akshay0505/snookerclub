import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "../../src/modules/auth/passwords.js";

describe("passwords", () => {
  it("hashes with argon2id and verifies", async () => {
    const h = await hashPassword("Green-Baize-147");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "Green-Baize-147")).toBe(true);
    expect(await verifyPassword(h, "green-baize-147")).toBe(false);
  });

  it("produces a different hash each time (salted)", async () => {
    expect(await hashPassword("Green-Baize-147")).not.toBe(await hashPassword("Green-Baize-147"));
  });

  it("returns false for a malformed hash instead of throwing", async () => {
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });

  it("rejects short, common, simple and username-based passwords", () => {
    expect(passwordProblem("short1")).toMatch(/at least 8/);
    expect(passwordProblem("Password123")).toMatch(/too common/);
    expect(passwordProblem("aaaaaaaaaa")).toMatch(/too simple/);
    expect(passwordProblem("ravi-2024-x", "ravi")).toMatch(/username/);
    expect(passwordProblem("Green-Baize-147", "ravi")).toBeNull();
  });
});
