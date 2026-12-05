import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, loginAs, resetDb, seedMasters, setupTestApp } from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());

let m: Awaited<ReturnType<typeof seedMasters>>;
beforeEach(async () => {
  await resetDb(ctx);
  m = await seedMasters(ctx);
  await createUser(ctx, { username: "boss", role: "admin" });
  await createUser(ctx, { username: "ravi" });
});

describe("masters", () => {
  it("lists table types with current rate and rounding for everyone", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const res = await w.get("/api/v1/table-types");
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((t: { name: string; currentRatePaise: number }) => [
        t.name,
        t.currentRatePaise,
      ]),
    ).toEqual([
      ["Royal", 30_000],
      ["Medium", 20_000],
    ]);
    expect(res.body.items[0]).toMatchObject({
      roundingStepMinutes: 15,
      roundingMode: "up",
      minChargeMinutes: 0,
    });
  });

  it("admin changes rounding settings and adds rates (now and scheduled), all audited", async () => {
    const a = await loginAs(ctx.app, "boss");
    const s = await a.put(`/api/v1/table-types/${m.royal.id}/settings`, {
      roundingStepMinutes: 5,
      roundingMode: "nearest",
      minChargeMinutes: 30,
    });
    expect(s.status).toBe(200);
    expect(s.body.tableType).toMatchObject({
      roundingStepMinutes: 5,
      roundingMode: "nearest",
      minChargeMinutes: 30,
    });
    expect(
      (
        await a.put(`/api/v1/table-types/${m.royal.id}/settings`, {
          roundingStepMinutes: 7,
          roundingMode: "up",
          minChargeMinutes: 0,
        })
      ).status,
    ).toBe(400);

    const now = await a.post(`/api/v1/table-types/${m.royal.id}/rates`, {
      ratePerHourPaise: 35_000,
    });
    expect(now.status).toBe(201);
    expect(now.body.tableType.currentRatePaise).toBe(35_000);

    const tomorrow = new Date(ctx.clock.now().getTime() + 24 * 3_600_000).toISOString();
    const later = await a.post(`/api/v1/table-types/${m.royal.id}/rates`, {
      ratePerHourPaise: 40_000,
      effectiveFrom: tomorrow,
    });
    expect(later.body.tableType.currentRatePaise).toBe(35_000);
    expect(later.body.tableType.nextRate).toMatchObject({ ratePerHourPaise: 40_000 });
    expect(later.body.tableType.rateHistory).toHaveLength(3);

    const past = new Date(ctx.clock.now().getTime() - 3_600_000).toISOString();
    expect(
      (
        await a.post(`/api/v1/table-types/${m.royal.id}/rates`, {
          ratePerHourPaise: 1,
          effectiveFrom: past,
        })
      ).body.error.code,
    ).toBe("RATE_IN_PAST");

    const audit = await a.get(`/api/v1/audit-logs?entityType=table_type&entityId=${m.royal.id}`);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual([
      "table_type.rate_add",
      "table_type.rate_add",
      "table_type.settings_update",
    ]);
  });

  it("admin manages tables; cannot deactivate a table that is in use", async () => {
    const a = await loginAs(ctx.app, "boss");
    const created = await a.post("/api/v1/tables", { name: "Table 5", tableTypeId: m.medium.id });
    expect(created.status).toBe(201);
    expect(created.body.table.sortOrder).toBe(5);
    expect(
      (await a.post("/api/v1/tables", { name: "table 5", tableTypeId: m.medium.id })).status,
    ).toBe(409);
    expect(
      (await a.patch(`/api/v1/tables/${created.body.table.id}`, { name: "Practice" })).body.table
        .name,
    ).toBe("Practice");

    await a.post("/api/v1/sessions", { tableId: m.t1.id });
    const busy = await a.patch(`/api/v1/tables/${m.t1.id}`, { isActive: false });
    expect(busy.status).toBe(422);
    expect(busy.body.error.code).toBe("TABLE_IN_USE");
    expect((await a.patch(`/api/v1/tables/${m.t2.id}`, { isActive: false })).status).toBe(200);
    expect((await a.get("/api/v1/tables")).body.items).toHaveLength(4);
    expect((await a.get("/api/v1/tables?all=1")).body.items).toHaveLength(5);
  });

  it("admin manages products; workers never see cost price", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const p = await a.post("/api/v1/products", {
      name: "Juice",
      category: "cold_drink",
      sellingPricePaise: 6_000,
      costPricePaise: 4_000,
    });
    expect(p.status).toBe(201);
    expect(p.body.product).toMatchObject({ costPricePaise: 4_000, unitLabel: "pc" });
    await a.patch(`/api/v1/products/${m.cola.id}`, { isActive: false });

    const adminList = (await a.get("/api/v1/products")).body.items;
    expect(adminList[0].costPricePaise).toBe(1_200);
    const workerList = (await w.get("/api/v1/products")).body.items;
    expect(workerList.map((x: { name: string }) => x.name)).toEqual(["Water", "Juice"]);
    for (const x of workerList) expect(x).not.toHaveProperty("costPricePaise");
    expect((await w.get("/api/v1/products?all=1")).body.items).toHaveLength(2);
    expect((await a.get("/api/v1/products?all=1")).body.items).toHaveLength(3);
  });

  it("workers get 403 on every admin endpoint", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const calls = [
      w.put(`/api/v1/table-types/${m.royal.id}/settings`, {
        roundingStepMinutes: 5,
        roundingMode: "up",
        minChargeMinutes: 0,
      }),
      w.post(`/api/v1/table-types/${m.royal.id}/rates`, { ratePerHourPaise: 1 }),
      w.post("/api/v1/tables", { name: "X", tableTypeId: m.royal.id }),
      w.patch(`/api/v1/tables/${m.t1.id}`, { name: "X" }),
      w.post("/api/v1/products", { name: "X", category: "other", sellingPricePaise: 1 }),
      w.patch(`/api/v1/products/${m.water.id}`, { sellingPricePaise: 1 }),
      w.post("/api/v1/sessions/00000000-0000-4000-8000-000000000000/void", { reason: "nope" }),
      w.post("/api/v1/bills/00000000-0000-4000-8000-000000000000/reopen", { reason: "nope" }),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
  });
});

describe("customers", () => {
  it("creates with a normalised phone, rejects duplicates and searches by name or phone", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await w.post("/api/v1/customers", { name: "Arjun Mehta", phone: "+91 98765-43210" });
    expect(c.status).toBe(201);
    expect(c.body.customer.phone).toBe("9876543210");
    expect(
      (await w.post("/api/v1/customers", { name: "Other", phone: "09876543210" })).status,
    ).toBe(409);
    expect(
      (await w.post("/api/v1/customers", { name: "Bad", phone: "12345" })).body.error.code,
    ).toBe("INVALID_PHONE");
    await w.post("/api/v1/customers", { name: "No Phone" });
    expect((await w.get("/api/v1/customers/search?q=arj")).body.items).toHaveLength(1);
    expect((await w.get("/api/v1/customers?q=43210")).body.items[0].name).toBe("Arjun Mehta");
    expect((await w.get("/api/v1/customers")).body.items).toHaveLength(2);
  });
});
