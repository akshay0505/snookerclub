import { ENGINE_VERSION, localTime } from "@snooker/billing-engine";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, loginAs, newKey, resetDb, seedMasters, setupTestApp } from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());

let m: Awaited<ReturnType<typeof seedMasters>>;
beforeEach(async () => {
  await resetDb(ctx);
  m = await seedMasters(ctx);
  await createUser(ctx, { username: "boss", role: "admin" });
  await createUser(ctx, { username: "ravi" });
});

type Client = Awaited<ReturnType<typeof loginAs>>;
const hhmm = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
/** A window around the test clock's current club-local time: from `before` minutes ago to `after` minutes ahead. */
function windowAround(before: number, after: number) {
  const nowLocal = localTime(ctx.clock.now(), "Asia/Kolkata").minutes;
  return { startTime: hhmm(nowLocal - before), endTime: hhmm(nowLocal + after) };
}
function rule(extra: object = {}) {
  return {
    name: "HAPPY HOUR",
    type: "percent",
    percentBasisPoints: 2_000,
    scope: "all",
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    ...windowAround(30, 180),
    ...extra,
  };
}
async function createRule(a: Client, extra: object = {}) {
  const res = await a.post("/api/v1/discounts", rule(extra));
  expect(res.status).toBe(201);
  return res.body.discount as { id: string; status: string };
}

describe("rules", () => {
  it("validates input", async () => {
    const a = await loginAs(ctx.app, "boss");
    const bad: [object, number][] = [
      [{ startTime: "11:00", endTime: "11:00" }, 400],
      [{ percentBasisPoints: 50 }, 400],
      [{ percentBasisPoints: 10_001 }, 400],
      [{ daysOfWeek: [] }, 400],
      [{ daysOfWeek: [7] }, 400],
      [{ startTime: "25:00" }, 400],
      [{ validFrom: "2026-05-02", validTo: "2026-05-01" }, 400],
      [{ type: "flat", percentBasisPoints: null }, 422],
      [{ scope: "table_type" }, 422],
      [{ scope: "table", tableId: "00000000-0000-4000-8000-000000000000" }, 422],
    ];
    for (const [extra, status] of bad) {
      const res = await a.post("/api/v1/discounts", rule(extra));
      expect(res.status, JSON.stringify(extra)).toBe(status);
    }
  });

  it("stores only the fields that belong to the chosen type and scope, and reports status", async () => {
    const a = await loginAs(ctx.app, "boss");
    const res = await a.post(
      "/api/v1/discounts",
      rule({
        type: "flat",
        flatAmountPaise: 5_000,
        percentBasisPoints: 2_000,
        scope: "table_type",
        tableTypeId: m.medium.id,
        tableId: m.t1.id,
      }),
    );
    expect(res.body.discount).toMatchObject({
      type: "flat",
      flatAmountPaise: 5_000,
      percentBasisPoints: null,
      scope: "table_type",
      tableTypeId: m.medium.id,
      tableId: null,
      status: "active",
    });
    const scheduled = await createRule(a, { name: "LATER", validFrom: "2099-01-01" });
    const expired = await createRule(a, { name: "OLD", validTo: "2000-01-01" });
    expect([scheduled.status, expired.status]).toEqual(["scheduled", "expired"]);
    const off = await a.post(`/api/v1/discounts/${scheduled.id}/toggle`);
    expect(off.body.discount).toMatchObject({ status: "off", isActive: false });
    expect(
      (await a.get("/api/v1/discounts")).body.items.map((d: { name: string; status: string }) => [
        d.name,
        d.status,
      ]),
    ).toEqual([
      ["HAPPY HOUR", "active"],
      ["LATER", "off"],
      ["OLD", "expired"],
    ]);
  });

  it("saves names in capitals, and accepts a whole-day window (00:00 to 24:00)", async () => {
    const a = await loginAs(ctx.app, "boss");
    const res = await a.post(
      "/api/v1/discounts",
      rule({ name: "  weekend special ", startTime: "00:00", endTime: "24:00" }),
    );
    expect(res.status).toBe(201);
    expect(res.body.discount).toMatchObject({
      name: "WEEKEND SPECIAL",
      startTime: "00:00",
      endTime: "24:00",
    });
    const renamed = await a.patch(`/api/v1/discounts/${res.body.discount.id}`, {
      name: "late night",
    });
    expect(renamed.body.discount.name).toBe("LATE NIGHT");
    expect(
      (await a.post("/api/v1/discounts", rule({ startTime: "24:00", endTime: "06:00" }))).status,
    ).toBe(400);
    expect((await a.post("/api/v1/discounts", rule({ endTime: "24:30" }))).status).toBe(400);
  });

  it("a whole-day rule discounts a session at any hour", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, { name: "All day", startTime: "00:00", endTime: "24:00" });
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id })).body.session;
    ctx.clock.advanceMinutes(60);
    const p = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body.preview;
    expect(p.lines.find((l: { lineType: string }) => l.lineType === "discount")).toMatchObject({
      description: "ALL DAY: 60 min",
      amountPaise: -4_000,
    });
  });

  it("warns (without blocking) when a rate override is not lower than the current rate", async () => {
    const a = await loginAs(ctx.app, "boss");
    const res = await a.post(
      "/api/v1/discounts",
      rule({ type: "rate_override", overrideRatePerHourPaise: 25_000 }),
    );
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([expect.stringContaining("Medium")]);
    const fine = await a.post(
      "/api/v1/discounts",
      rule({ type: "rate_override", overrideRatePerHourPaise: 15_000 }),
    );
    expect(fine.body.warnings).toEqual([]);
  });

  it("every edit is audit-logged with before and after", async () => {
    const a = await loginAs(ctx.app, "boss");
    const d = await createRule(a);
    await a.patch(`/api/v1/discounts/${d.id}`, { percentBasisPoints: 3_000 });
    const audit = (await a.get(`/api/v1/audit-logs?entityType=discount&entityId=${d.id}`)).body
      .items;
    expect(audit[0]).toMatchObject({
      action: "discount.update",
      before: { percentBasisPoints: 2_000 },
      after: { percentBasisPoints: 3_000 },
    });
    expect(audit[1].action).toBe("discount.create");
  });

  it("workers cannot read or change rules, but can see the names of offers running now", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const d = await createRule(a, { scope: "table_type", tableTypeId: m.medium.id });
    const calls = [
      w.get("/api/v1/discounts"),
      w.post("/api/v1/discounts", rule()),
      w.patch(`/api/v1/discounts/${d.id}`, { name: "x" }),
      w.post(`/api/v1/discounts/${d.id}/toggle`),
      w.post("/api/v1/discounts/simulate", {
        tableId: m.t3.id,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
      }),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(403);
    const now = (await w.get("/api/v1/discounts/active-now")).body.items;
    expect(now).toEqual([
      { id: d.id, name: "HAPPY HOUR", tableIds: expect.arrayContaining([m.t3.id, m.t4.id]) },
    ]);
    expect(now[0].tableIds).toHaveLength(2);
  });
});

describe("billing with discounts", () => {
  it("the preview, the close and the bill agree; the bill shows a separate discount line; engine version is bumped", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, { scope: "table_type", tableTypeId: m.medium.id });
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id })).body.session; // Medium ₹200/h
    ctx.clock.advanceMinutes(60);

    const preview = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body;
    expect(preview.preview).toMatchObject({
      tableChargePaise: 20_000,
      discountPaise: -4_000,
      totalPaise: 16_000,
    });
    const line = preview.preview.lines.find((l: { lineType: string }) => l.lineType === "discount");
    expect(line).toMatchObject({ description: "HAPPY HOUR: 60 min", amountPaise: -4_000 });
    expect(line.meta).toEqual({ discountedMinutes: 60 }); // workers see minutes, not the rule

    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: preview.version,
      payments: [{ method: "cash", amountPaise: 16_000 }],
    });
    expect(close.status).toBe(201);
    const bill = close.body.bill;
    expect(bill).toMatchObject({ totalPaise: 16_000, engineVersion: ENGINE_VERSION });
    expect(
      bill.lines.map((l: { lineType: string; amountPaise: number }) => [l.lineType, l.amountPaise]),
    ).toEqual([
      ["table", 20_000],
      ["discount", -4_000],
    ]);
    const adminView = (await a.get(`/api/v1/bills/${bill.id}`)).body.bill.lines[1].meta;
    expect(adminView.rule).toMatchObject({ name: "HAPPY HOUR", percentBasisPoints: 2_000 });
  });

  it("editing or switching off a rule never changes a closed bill", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const d = await createRule(a);
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id })).body.session;
    ctx.clock.advanceMinutes(60);
    const bill = (
      await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
        version: 1,
        payments: [{ method: "cash", amountPaise: 16_000 }],
      })
    ).body.bill;

    await a.patch(`/api/v1/discounts/${d.id}`, { percentBasisPoints: 5_000, name: "CHANGED" });
    await a.post(`/api/v1/discounts/${d.id}/toggle`);
    const again = (await a.get(`/api/v1/bills/${bill.id}`)).body.bill;
    expect(again.totalPaise).toBe(16_000);
    expect(again.lines[1]).toMatchObject({
      description: "HAPPY HOUR: 60 min",
      amountPaise: -4_000,
    });
    expect(again.lines[1].meta.rule).toMatchObject({
      name: "HAPPY HOUR",
      percentBasisPoints: 2_000,
    });
  });

  it("the best of several matching rules applies once; out-of-scope tables get nothing", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, { name: "TEN", percentBasisPoints: 1_000 });
    await createRule(a, { name: "FIFTY OFF", type: "flat", flatAmountPaise: 5_000 });
    await createRule(a, {
      name: "ROYAL ONLY",
      scope: "table_type",
      tableTypeId: m.royal.id,
      percentBasisPoints: 9_000,
    });
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id })).body.session;
    ctx.clock.advanceMinutes(60);
    const p = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body.preview;
    expect(p.lines.filter((l: { lineType: string }) => l.lineType === "discount")).toHaveLength(1);
    expect(p.discountPaise).toBe(-5_000); // flat ₹50 beats 10% of ₹200
  });

  it("only the minutes inside the window are discounted", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, windowAround(-30, 120)); // starts 30 minutes from now
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id })).body.session;
    ctx.clock.advanceMinutes(60);
    const line = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body.preview.lines.find(
      (l: { lineType: string }) => l.lineType === "discount",
    );
    expect(line.meta.discountedMinutes).toBe(30);
    expect(line.amountPaise).toBe(-2_000);
  });

  it("the board tags tables with running offers and reports the session's discount", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, { name: "MEDIUM MONDAY", scope: "table_type", tableTypeId: m.medium.id });
    await w.post("/api/v1/sessions", { tableId: m.t4.id });
    ctx.clock.advanceMinutes(30);
    const board = (await w.get("/api/v1/board")).body.tables;
    const byName = Object.fromEntries(board.map((t: { name: string }) => [t.name, t]));
    expect(byName["Table 1"].offerNames).toEqual([]);
    expect(byName["Table 3"].offerNames).toEqual(["MEDIUM MONDAY"]);
    expect(byName["Table 4"].session).toMatchObject({
      tableChargePaise: 10_000,
      discountPaise: -2_000,
      totalPaise: 8_000,
    });
  });

  it("counter sales are never discounted", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await createRule(a, { percentBasisPoints: 10_000 });
    const sale = await w.postIdem("/api/v1/counter-sales", newKey(), {
      items: [{ productId: m.water.id, quantity: 1 }],
      payments: [{ method: "cash", amountPaise: 2_000 }],
    });
    expect(sale.body.bill.totalPaise).toBe(2_000);
  });
});

describe("simulator", () => {
  it("bills a made-up session with and without discounts, honouring pauses and switched-off rules on request", async () => {
    const a = await loginAs(ctx.app, "boss");
    const d = await createRule(a);
    await a.post(`/api/v1/discounts/${d.id}/toggle`); // switched off
    const start = ctx.clock.now();
    const end = new Date(start.getTime() + 90 * 60_000);
    const pause = {
      from: new Date(start.getTime() + 30 * 60_000).toISOString(),
      to: new Date(start.getTime() + 60 * 60_000).toISOString(),
    };
    const body = {
      tableId: m.t3.id,
      startedAt: start.toISOString(),
      endedAt: end.toISOString(),
      pauses: [pause],
    };

    const off = (await a.post("/api/v1/discounts/simulate", body)).body;
    expect(off.without.totalPaise).toBe(20_000); // 60 played minutes × ₹200/h
    expect(off.with.totalPaise).toBe(20_000);
    const tried = (await a.post("/api/v1/discounts/simulate", { ...body, includeRuleIds: [d.id] }))
      .body;
    expect(tried.with).toMatchObject({ discountPaise: -4_000, totalPaise: 16_000 });
    expect(tried.without.totalPaise).toBe(20_000);

    const bad = await a.post("/api/v1/discounts/simulate", {
      ...body,
      pauses: [{ from: pause.to, to: pause.from }],
    });
    expect(bad.body.error.code).toBe("BAD_PAUSE");
  });
});
