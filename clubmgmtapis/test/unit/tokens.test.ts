import { describe, expect, it } from "vitest";
import { createTokenService } from "../../src/modules/auth/tokens.js";

const base = {
  accessSecret: "a".repeat(16) + "Kq8vN2xR7pL4mW9z",
  refreshSecret: "b".repeat(16) + "Zt5nQ8wE2rU7iO4p",
  accessTtlMin: 15,
  refreshTtlDays: 7,
};

describe("tokens", () => {
  it("signs and verifies an access token", async () => {
    const t = createTokenService(base);
    const token = await t.signAccess({ userId: "u1", role: "worker" });
    expect(await t.verifyAccess(token)).toEqual({ userId: "u1", role: "worker" });
  });

  it("rejects an expired access token with TOKEN_EXPIRED", async () => {
    let now = new Date("2026-01-01T10:00:00Z");
    const t = createTokenService({ ...base, now: () => now });
    const token = await t.signAccess({ userId: "u1", role: "admin" });
    now = new Date("2026-01-01T10:14:00Z");
    await expect(t.verifyAccess(token)).resolves.toBeTruthy();
    now = new Date("2026-01-01T10:16:00Z");
    await expect(t.verifyAccess(token)).rejects.toMatchObject({
      status: 401,
      code: "TOKEN_EXPIRED",
    });
  });

  it("does not accept a refresh token as an access token or the reverse", async () => {
    const t = createTokenService(base);
    const refresh = await t.signRefresh(
      { userId: "u1", jti: "j1", familyId: "f1" },
      t.refreshExpiry(),
    );
    await expect(t.verifyAccess(refresh)).rejects.toMatchObject({ status: 401 });
    const access = await t.signAccess({ userId: "u1", role: "admin" });
    expect(await t.verifyRefresh(access)).toBeNull();
  });

  it("rejects a token signed with another secret", async () => {
    const t1 = createTokenService(base);
    const t2 = createTokenService({ ...base, accessSecret: "c".repeat(16) + "Zt5nQ8wE2rU7iO4p" });
    await expect(
      t2.verifyAccess(await t1.signAccess({ userId: "u1", role: "admin" })),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("round-trips refresh claims and expires them", async () => {
    let now = new Date("2026-01-01T00:00:00Z");
    const t = createTokenService({ ...base, now: () => now });
    const exp = t.refreshExpiry();
    expect(exp.toISOString()).toBe("2026-01-08T00:00:00.000Z");
    const token = await t.signRefresh({ userId: "u1", jti: "j1", familyId: "f1" }, exp);
    expect(await t.verifyRefresh(token)).toEqual({ userId: "u1", jti: "j1", familyId: "f1" });
    now = new Date("2026-01-08T00:00:01Z");
    expect(await t.verifyRefresh(token)).toBeNull();
  });
});
