import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, loginAs, resetDb, setupTestApp } from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());
beforeEach(() => resetDb(ctx));

describe("settings", () => {
  it("any user can read; admin updates and the change is audited", async () => {
    const boss = await createUser(ctx, { username: "boss", role: "admin" });
    await createUser(ctx, { username: "ravi" });
    const worker = await loginAs(ctx.app, "ravi");
    const admin = await loginAs(ctx.app, "boss");

    expect((await worker.get("/api/v1/settings")).body.settings).toMatchObject({
      clubName: "Snooker Club",
      timezone: "Asia/Kolkata",
      businessDayCutoffHour: 6,
      billPrefix: "SC",
    });

    const res = await admin.patch("/api/v1/settings", {
      clubName: "Cue Masters",
      businessDayCutoffHour: 5,
    });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ clubName: "Cue Masters", businessDayCutoffHour: 5 });

    const audit = await admin.get("/api/v1/audit-logs?entityType=settings");
    expect(audit.body.items[0]).toMatchObject({
      action: "settings.update",
      userId: boss.id,
      before: { clubName: "Snooker Club" },
      after: { clubName: "Cue Masters" },
    });
  });

  it("validates input", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    for (const body of [
      { timezone: "Mars/Base" },
      { businessDayCutoffHour: 24 },
      { billPrefix: "sc-1" },
      {},
      { unknown: 1 },
    ]) {
      expect((await admin.patch("/api/v1/settings", body)).status).toBe(400);
    }
  });
});

describe("audit log", () => {
  it("filters and paginates newest first", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    for (let i = 0; i < 5; i++) await admin.patch("/api/v1/settings", { clubName: `Club ${i}` });
    await admin.post("/api/v1/users", {
      name: "R",
      username: "ravi",
      role: "worker",
      temporaryPassword: "Temp-Cue-2026",
    });

    const p1 = await admin.get("/api/v1/audit-logs?entityType=settings&limit=3");
    expect(p1.body.items).toHaveLength(3);
    expect(p1.body.items[0].after.clubName).toBe("Club 4");
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await admin.get(
      `/api/v1/audit-logs?entityType=settings&limit=3&cursor=${p1.body.nextCursor}`,
    );
    expect(p2.body.items.map((i: { after: { clubName: string } }) => i.after.clubName)).toEqual([
      "Club 1",
      "Club 0",
    ]);
    expect(p2.body.nextCursor).toBeNull();

    const future = new Date(Date.now() + 60_000).toISOString();
    expect(
      (await admin.get(`/api/v1/audit-logs?from=${encodeURIComponent(future)}`)).body.items,
    ).toHaveLength(0);
    expect((await admin.get("/api/v1/audit-logs?from=yesterday")).status).toBe(400);
  });
});
