import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, loginAs, PASSWORD, resetDb, setupTestApp } from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());
beforeEach(() => resetDb(ctx));

describe("users (admin)", () => {
  it("creates a worker with a temporary password and audits it", async () => {
    const boss = await createUser(ctx, { username: "boss", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    const res = await admin.post("/api/v1/users", {
      name: "Ravi K",
      username: "ravi",
      role: "worker",
      temporaryPassword: "Temp-Cue-2026",
    });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      username: "ravi",
      role: "worker",
      isActive: true,
      mustChangePassword: true,
    });
    expect(res.body.user.passwordHash).toBeUndefined();

    const audit = await admin.get("/api/v1/audit-logs?entityType=user");
    const entry = audit.body.items.find((i: { action: string }) => i.action === "user.create");
    expect(entry).toMatchObject({ userId: boss.id, userName: "boss", entityId: res.body.user.id });
    expect(entry.requestId).toBeTruthy();
    expect(JSON.stringify(entry)).not.toContain("argon2");

    const worker = await loginAs(ctx.app, "ravi", "Temp-Cue-2026");
    expect((await worker.get("/api/v1/auth/me")).body.user.mustChangePassword).toBe(true);
  });

  it("rejects duplicate usernames case-insensitively and weak passwords", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    await createUser(ctx, { username: "ravi" });
    const admin = await loginAs(ctx.app, "boss");
    const dup = await admin.post("/api/v1/users", {
      name: "R",
      username: "RAVI",
      role: "worker",
      temporaryPassword: "Temp-Cue-2026",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("USERNAME_TAKEN");
    const weak = await admin.post("/api/v1/users", {
      name: "S",
      username: "sam",
      role: "worker",
      temporaryPassword: "12345678",
    });
    expect(weak.status).toBe(422);
    const bad = await admin.post("/api/v1/users", {
      name: "S",
      username: "s",
      role: "owner",
      temporaryPassword: "x",
    });
    expect(bad.status).toBe(400);
  });

  it("cannot deactivate or demote the last active admin", async () => {
    const boss = await createUser(ctx, { username: "boss", role: "admin" });
    const other = await createUser(ctx, { username: "boss2", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");

    expect((await admin.patch(`/api/v1/users/${other.id}`, { isActive: false })).status).toBe(200);
    const self = await admin.patch(`/api/v1/users/${boss.id}`, { role: "worker" });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe("LAST_ADMIN");
    const deact = await admin.patch(`/api/v1/users/${boss.id}`, { isActive: false });
    expect(deact.body.error.code).toBe("LAST_ADMIN");
  });

  it("cannot deactivate yourself", async () => {
    const boss = await createUser(ctx, { username: "boss", role: "admin" });
    await createUser(ctx, { username: "boss2", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    const res = await admin.patch(`/api/v1/users/${boss.id}`, { isActive: false });
    expect(res.body.error.code).toBe("CANNOT_DEACTIVATE_SELF");
  });

  it("resets a password, forcing a change and logging the user out", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const ravi = await createUser(ctx, { username: "ravi" });
    const admin = await loginAs(ctx.app, "boss");
    const worker = await loginAs(ctx.app, "ravi");

    const res = await admin.post(`/api/v1/users/${ravi.id}/reset-password`, {
      temporaryPassword: "Reset-Cue-2026",
    });
    expect(res.status).toBe(200);
    expect(res.body.user.mustChangePassword).toBe(true);
    expect((await worker.post("/api/v1/auth/refresh")).status).toBe(401);
    await expect(loginAs(ctx.app, "ravi", PASSWORD)).rejects.toThrow();
    await loginAs(ctx.app, "ravi", "Reset-Cue-2026");
  });

  it("returns 404 for unknown or malformed ids", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    expect((await admin.patch("/api/v1/users/not-a-uuid", { name: "x" })).status).toBe(404);
    expect(
      (await admin.patch("/api/v1/users/00000000-0000-4000-8000-000000000000", { name: "x" }))
        .status,
    ).toBe(404);
  });
});

describe("worker access", () => {
  it("gets 403 on every admin route", async () => {
    const ravi = await createUser(ctx, { username: "ravi" });
    const w = await loginAs(ctx.app, "ravi");
    const calls = [
      w.get("/api/v1/users"),
      w.post("/api/v1/users", {
        name: "x",
        username: "xxx",
        role: "admin",
        temporaryPassword: "Temp-Cue-2026",
      }),
      w.patch(`/api/v1/users/${ravi.id}`, { role: "admin" }),
      w.post(`/api/v1/users/${ravi.id}/reset-password`, { temporaryPassword: "Temp-Cue-2026" }),
      w.get("/api/v1/audit-logs"),
      w.patch("/api/v1/settings", { clubName: "Hacked" }),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }
  });
});
