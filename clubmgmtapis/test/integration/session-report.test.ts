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

describe("sessions report", () => {
  it("lists paid sessions broken into columns, plus running ones, for a date range", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");

    // Arjun has 30 membership minutes on Medium tables.
    const c = (await a.post("/api/v1/customers", { name: "Arjun" })).body.customer;
    const p = (
      await a.post("/api/v1/membership-plans", {
        name: "Medium 30",
        pricePaise: 100_000,
        minutes: 30,
        tableTypeId: m.medium.id,
        validityDays: 30,
      })
    ).body.plan;
    await a.postIdem(`/api/v1/customers/${c.id}/recharge`, newKey(), {
      planId: p.id,
      method: "cash",
    });

    // 60 min on Table 3 (Medium, ₹200/h) with two waters; membership used; part cash, rest credit.
    const s = (await w.post("/api/v1/sessions", { tableId: m.t3.id, customerId: c.id })).body
      .session;
    await w.post(`/api/v1/sessions/${s.id}/items`, { productId: m.water.id, quantity: 1 });
    await w.post(`/api/v1/sessions/${s.id}/items`, { productId: m.water.id, quantity: 1 });
    ctx.clock.advanceMinutes(60);
    const pv = (await w.get(`/api/v1/sessions/${s.id}/bill-preview?useMembership=1`)).body;
    const total = pv.preview.totalPaise as number;
    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: pv.version,
      useMembership: true,
      payments: [
        { method: "cash", amountPaise: 5_000 },
        { method: "credit", amountPaise: total - 5_000 },
      ],
    });
    expect(close.status).toBe(201);

    // A walk-in still playing on Table 1.
    await w.post("/api/v1/sessions", { tableId: m.t1.id, walkInName: "Rohit" });
    ctx.clock.advanceMinutes(15);

    const r = (await w.get("/api/v1/sessions/report")).body;
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      status: "open",
      customerName: "Rohit",
      tables: ["Table 1"],
      billId: null,
      endedAt: null,
      playedMinutes: 15,
      cashPaise: 0,
    });
    const paid = r.rows[1];
    expect(paid).toMatchObject({
      status: "closed",
      customerName: "Arjun",
      tables: ["Table 3"],
      playedMinutes: 60,
      tableChargePaise: 20_000,
      freeMinutes: 30,
      membershipPaise: -10_000,
      items: [{ name: m.water.name, quantity: 2, amountPaise: 2 * m.water.sellingPricePaise }],
      itemsPaise: 2 * m.water.sellingPricePaise,
      totalPaise: total,
      cashPaise: 5_000,
      upiPaise: 0,
      creditPaise: total - 5_000,
    });
    expect(paid.paymentMethods.sort()).toEqual(["cash", "credit"]);
    expect(paid.endedAt).toBeTruthy();
    // Totals count paid sessions only.
    expect(r.totals).toMatchObject({ sessions: 1, totalPaise: total, creditPaise: total - 5_000 });

    // Another day has nothing; workers see only today; ranges are checked.
    const yesterday = new Date(Date.parse(r.today) - 86_400_000).toISOString().slice(0, 10);
    const past = (await a.get(`/api/v1/sessions/report?from=${yesterday}&to=${yesterday}`)).body;
    expect(past.rows).toEqual([]);
    expect((await w.get(`/api/v1/sessions/report?from=${yesterday}`)).status).toBe(403);
    expect((await a.get(`/api/v1/sessions/report?from=${r.today}&to=${yesterday}`)).status).toBe(
      422,
    );
    expect((await a.get("/api/v1/sessions/report?from=2026-01-01&to=2026-03-01")).status).toBe(422);
  });
});
