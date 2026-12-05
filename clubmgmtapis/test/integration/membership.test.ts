import { sql } from "drizzle-orm";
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
const q = async <T>(text: ReturnType<typeof sql>) => (await ctx.db.execute(text)).rows as T[];

async function customer(c: Client, name = "Arjun") {
  return (await c.post("/api/v1/customers", { name, ignoreDuplicates: true })).body.customer as {
    id: string;
  };
}
/** ₹1,000 for 30 minutes on Medium tables, valid 30 days (unless overridden). */
async function plan(a: Client, extra: object = {}) {
  const res = await a.post("/api/v1/membership-plans", {
    name: "Medium 30",
    pricePaise: 100_000,
    minutes: 30,
    tableTypeId: m.medium.id,
    validityDays: 30,
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body.plan as { id: string };
}
function buy(c: Client, customerId: string, planId: string, method = "cash") {
  return c.postIdem(`/api/v1/customers/${customerId}/recharge`, newKey(), { planId, method });
}
const membership = async (c: Client, id: string) =>
  (await c.get(`/api/v1/customers/${id}/membership`)).body;
async function play(c: Client, tableId: string, customerId: string | null, minutes: number) {
  const s = (
    await c.post("/api/v1/sessions", {
      tableId,
      ...(customerId ? { customerId } : { walkInName: "Guest" }),
    })
  ).body.session;
  ctx.clock.advanceMinutes(minutes);
  return s as { id: string };
}
const preview = async (c: Client, id: string, use = false) =>
  (await c.get(`/api/v1/sessions/${id}/bill-preview${use ? "?useMembership=1" : ""}`)).body;
async function close(c: Client, id: string, payments: object[], useMembership = false) {
  const v = (await c.get(`/api/v1/sessions/${id}`)).body.session.version;
  return c.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
    version: v,
    payments,
    useMembership,
  });
}

describe("plans", () => {
  it("admin manages plans; workers see only active ones and cannot change them", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const p = await plan(a);
    const off = await plan(a, { name: "Old plan" });
    await a.patch(`/api/v1/membership-plans/${off.id}`, { isActive: false });
    expect((await a.get("/api/v1/membership-plans")).body.items).toHaveLength(2);
    expect((await w.get("/api/v1/membership-plans")).body.items).toEqual([
      expect.objectContaining({ id: p.id, tableTypeName: "Medium", minutes: 30 }),
    ]);
    const bad = { name: "x", pricePaise: 100, minutes: 0, tableTypeId: null, validityDays: null };
    expect((await a.post("/api/v1/membership-plans", bad)).status).toBe(400);
    expect((await w.post("/api/v1/membership-plans", { ...bad, minutes: 10 })).status).toBe(403);
    expect((await w.patch(`/api/v1/membership-plans/${p.id}`, { minutes: 999 })).status).toBe(403);
  });
});

describe("buying a membership", () => {
  it("₹1,000 buys 30 Medium minutes, no money balance; a replay records once", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const p = await plan(a);
    const c = await customer(w);
    const key = newKey();
    const body = { planId: p.id, method: "upi", reference: "UTR1" };
    const res = await w.postIdem(`/api/v1/customers/${c.id}/recharge`, key, body);
    expect(res.status).toBe(201);
    expect(res.body.lot).toMatchObject({ minutes: 30, tableTypeName: "Medium" });
    expect(res.body.walletBalancePaise).toBeUndefined();
    expect(res.body.bill).toMatchObject({
      kind: "recharge",
      totalPaise: 100_000,
      payments: [expect.objectContaining({ method: "upi", amountPaise: 100_000 })],
    });
    expect(res.body.bill.lines[0].description).toBe(
      "Membership: Medium 30 (30 min on Medium, 30 days)",
    );
    expect(new Date(res.body.lot.expiresAt).getTime() - ctx.clock.now().getTime()).toBe(
      30 * 86_400_000,
    );
    const again = await w.postIdem(`/api/v1/customers/${c.id}/recharge`, key, body);
    expect(again.headers["idempotent-replayed"]).toBe("true");

    expect(await membership(w, c.id)).toMatchObject({
      totalMinutes: 30,
      minutes: [{ tableTypeName: "Medium", minutes: 30 }],
      lots: [expect.objectContaining({ source: "recharge", billNumber: res.body.bill.billNumber })],
    });
    expect((await a.get("/api/v1/bills")).body.summary).toMatchObject({
      totalPaise: 0,
      rechargePaise: 100_000,
      upiPaise: 100_000,
    });
  });

  it("needs a plan; refuses unknown customers, inactive customers and plans that are off", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    const p = await plan(a);
    expect(
      (
        await w.postIdem(`/api/v1/customers/${c.id}/recharge`, newKey(), {
          amountPaise: 25_000,
          method: "cash",
        })
      ).status,
    ).toBe(400);
    expect((await buy(w, "00000000-0000-4000-8000-000000000000", p.id)).status).toBe(404);
    await a.patch(`/api/v1/membership-plans/${p.id}`, { isActive: false });
    expect((await buy(w, c.id, p.id)).body.error.code).toBe("UNKNOWN_PLAN");
    await a.patch(`/api/v1/membership-plans/${p.id}`, { isActive: true });
    await a.patch(`/api/v1/customers/${c.id}`, { isActive: false });
    expect((await buy(w, c.id, p.id)).body.error.code).toBe("CUSTOMER_INACTIVE");
  });

  it("there is no wallet payment method any more, for sessions, counter sales or tabs", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    const sale = await w.postIdem("/api/v1/counter-sales", newKey(), {
      customerId: c.id,
      items: [{ productId: m.water.id, quantity: 1 }],
      payments: [{ method: "wallet", amountPaise: 2_000 }],
    });
    expect(sale.status).toBe(400);
    const s = await play(w, m.t1.id, c.id, 60);
    expect((await close(w, s.id, [{ method: "wallet", amountPaise: 30_000 }])).status).toBe(400);
  });
});

describe("applying the membership at close", () => {
  it("is offered but off by default; applied on request it covers the first 30 minutes", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a)).id);
    const s = await play(w, m.t3.id, c.id, 45); // Medium, ₹200/h

    const board = (await w.get("/api/v1/board")).body.tables.find(
      (t: { name: string }) => t.name === "Table 3",
    );
    expect(board.session).toMatchObject({ membershipMinutes: 30, totalPaise: 15_000 });

    const off = await preview(w, s.id);
    expect(off.preview.totalPaise).toBe(15_000);
    expect(off.preview.freeMinutesUsed).toBe(0);
    expect(off.membership).toEqual({
      customerId: c.id,
      availableMinutes: 30,
      usableMinutes: 30,
      applied: false,
    });
    const on = await preview(w, s.id, true);
    expect(on.preview.totalPaise).toBe(5_000); // 15 paid minutes
    expect(on.membership.applied).toBe(true);
    expect(
      on.preview.lines.find((l: { lineType: string }) => l.lineType === "free_minutes"),
    ).toMatchObject({ description: "Membership: 30 min", amountPaise: 0 });

    const res = await close(w, s.id, [{ method: "cash", amountPaise: 5_000 }], true);
    expect(res.status).toBe(201);
    const mb = await membership(w, c.id);
    expect(mb.totalMinutes).toBe(0);
    expect(mb.usage[0]).toMatchObject({
      kind: "bill",
      minutes: 30,
      billNumber: res.body.bill.billNumber,
      createdByName: "ravi",
    });
  });

  it("closing without applying it keeps the minutes", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a)).id);
    const s = await play(w, m.t3.id, c.id, 30);
    expect((await close(w, s.id, [{ method: "cash", amountPaise: 10_000 }])).status).toBe(201);
    expect((await membership(w, c.id)).totalMinutes).toBe(30);
  });

  it("a Medium-only membership is not offered on a Royal table, nor to walk-ins", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a)).id);
    const royal = await play(w, m.t1.id, c.id, 30);
    const pv = await preview(w, royal.id, true);
    expect(pv.membership).toBeNull();
    expect(pv.preview.freeMinutesUsed).toBe(0);
    const guest = await play(w, m.t3.id, null, 30);
    expect((await preview(w, guest.id, true)).membership).toBeNull();
  });

  it("expired minutes are never used; the expiry job records them and is safe to repeat", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a, { validityDays: 1 })).id);
    ctx.clock.advanceMinutes(25 * 60);
    const s = await play(w, m.t3.id, c.id, 30);
    const pv = await preview(w, s.id, true);
    expect(pv.membership).toBeNull();
    expect(pv.preview.freeMinutesUsed).toBe(0);
    expect((await a.post("/api/v1/memberships/expire")).body).toEqual({ lots: 1, minutes: 30 });
    expect((await a.post("/api/v1/memberships/expire")).body).toEqual({ lots: 0, minutes: 0 });
    const mb = await membership(w, c.id);
    expect(mb.lots[0]).toMatchObject({ status: "expired", minutesRemaining: 0 });
    expect(mb.usage[0]).toMatchObject({ kind: "expiry", minutes: 30 });
  });
});

describe("reopen", () => {
  it("restores the exact lot; closing again can use it again", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a)).id);
    const s = await play(w, m.t3.id, c.id, 45);
    const bill = (await close(w, s.id, [{ method: "cash", amountPaise: 5_000 }], true)).body.bill;
    const re = await a.post(`/api/v1/bills/${bill.id}/reopen`, { reason: "Wrong customer" });
    expect(re.body.freeMinutesRestored).toEqual([
      expect.objectContaining({ minutes: 30, expired: false }),
    ]);
    const mb = await membership(w, c.id);
    expect(mb.totalMinutes).toBe(30);
    expect(mb.usage[0].restoredAt).toBeTruthy();
    expect((await close(w, s.id, [{ method: "cash", amountPaise: 5_000 }], true)).status).toBe(201);
    expect((await membership(w, c.id)).totalMinutes).toBe(0);
  });

  it("after the lot has expired, the minutes are restored and immediately expired", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a, { validityDays: 1 })).id);
    const s = await play(w, m.t3.id, c.id, 30);
    const bill = (await close(w, s.id, [], true)).body.bill; // fully covered
    expect(bill.totalPaise).toBe(0);
    ctx.clock.advanceMinutes(2 * 24 * 60);
    const re = await a.post(`/api/v1/bills/${bill.id}/reopen`, { reason: "Late correction" });
    expect(re.body.freeMinutesRestored).toEqual([
      expect.objectContaining({ minutes: 30, expired: true }),
    ]);
    const mb = await membership(w, c.id);
    expect(mb.totalMinutes).toBe(0);
    expect(mb.usage.map((h: { kind: string }) => h.kind).slice(0, 2)).toEqual(["expiry", "bill"]);
  });

  it("a membership bill reopens fully when unused, and is refused once played", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    const p = await plan(a);
    const r1 = (await buy(w, c.id, p.id)).body.bill;
    expect(
      (await a.post(`/api/v1/bills/${r1.id}/reopen`, { reason: "Sold by mistake" })).status,
    ).toBe(200);
    expect((await membership(w, c.id)).totalMinutes).toBe(0);

    const r2 = (await buy(w, c.id, p.id)).body.bill;
    const s = await play(w, m.t3.id, c.id, 10);
    await close(w, s.id, [], true);
    const refused = await a.post(`/api/v1/bills/${r2.id}/reopen`, { reason: "Too late" });
    expect(refused.body.error.code).toBe("RECHARGE_ALREADY_USED");
  });
});

describe("concurrency", () => {
  it("a close waiting on the member lock sees minutes another bill just used", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a)).id);
    const s = await play(w, m.t3.id, c.id, 30);
    const [lot] = await q<{ id: string }>(sql`select id from free_minute_lots`);
    const other = await ctx.pool.connect();
    try {
      await other.query("begin");
      await other.query("select id from customers where id = $1 for no key update", [c.id]);
      await other.query("update free_minute_lots set minutes_remaining = 0 where id = $1", [
        lot!.id,
      ]);
      await other.query(
        "insert into free_minute_usages (lot_id, kind, minutes_used) values ($1, 'adjustment', 30)",
        [lot!.id],
      );
      const pending = close(w, s.id, [], true); // expects the minutes to cover it all
      await new Promise((r) => setTimeout(r, 300));
      await other.query("commit");
      // Under the lock the engine sees no minutes left, so ₹0 of payments does not add up.
      expect((await pending).body.error.code).toBe("PAYMENT_MISMATCH");
    } finally {
      other.release();
    }
  });

  it("two sessions closing together never take the same minutes", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    await buy(w, c.id, (await plan(a, { minutes: 60 })).id);
    const s1 = await play(w, m.t3.id, c.id, 0);
    const s2 = await play(w, m.t4.id, c.id, 0);
    ctx.clock.advanceMinutes(45);
    // Both expect 45 free minutes; only 60 exist, so one ₹0 close must be refused.
    const results = await Promise.all([s1, s2].map((s) => close(w, s.id, [], true)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const [left] = await q<{ minutes_remaining: number }>(
      sql`select minutes_remaining from free_minute_lots`,
    );
    expect(left!.minutes_remaining).toBe(15);
  });
});

describe("admin tools", () => {
  it("adds and removes minutes, audited; the summary adds up", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    const adj = (body: object) => a.post(`/api/v1/customers/${c.id}/membership/adjustments`, body);
    expect(
      (
        await adj({
          deltaMinutes: 60,
          tableTypeId: m.royal.id,
          validityDays: 3,
          reason: "Tournament prize",
        })
      ).status,
    ).toBe(201);
    expect(
      (await adj({ deltaMinutes: -70, tableTypeId: m.royal.id, reason: "Too many" })).body.error
        .code,
    ).toBe("NOT_ENOUGH_MINUTES");
    await adj({ deltaMinutes: -20, tableTypeId: m.royal.id, reason: "Given by mistake" });
    expect((await membership(w, c.id)).minutes).toEqual([
      expect.objectContaining({ tableTypeName: "Royal", minutes: 40 }),
    ]);
    const audit = (
      await a.get(`/api/v1/audit-logs?entityType=customer&entityId=${c.id}`)
    ).body.items.map((i: { action: string }) => i.action);
    expect(audit.filter((x: string) => x === "membership.adjust_minutes")).toHaveLength(2);
    expect((await a.get("/api/v1/memberships/summary")).body).toEqual({
      membersWithMinutes: 1,
      minutesOutstanding: 40,
      minutesExpiringIn7Days: 40,
    });
  });

  it("workers can sell and view memberships, but cannot adjust, see the summary or run expiry", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w);
    const calls = [
      w.post(`/api/v1/customers/${c.id}/membership/adjustments`, {
        deltaMinutes: 10,
        reason: "test it",
      }),
      w.get("/api/v1/memberships/summary"),
      w.post("/api/v1/memberships/expire"),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(403);
    expect((await w.get(`/api/v1/customers/${c.id}/membership`)).status).toBe(200);
  });
});

describe("invariants", () => {
  it("after random purchases, sessions, reopens and adjustments, every lot adds up", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const people = [await customer(w, "P1"), await customer(w, "P2")];
    const plans = [
      await plan(a),
      await plan(a, { name: "Any", tableTypeId: null, minutes: 45, validityDays: null }),
    ];
    const closed: string[] = [];
    let seed = 11;
    const rand = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let i = 0; i < 30; i++) {
      const p = people[rand(2)]!;
      const op = rand(4);
      if (op === 0) {
        await buy(w, p.id, plans[rand(2)]!.id);
      } else if (op === 1) {
        const tables = [m.t1, m.t2, m.t3, m.t4];
        const free = (await w.get("/api/v1/board")).body.tables.find(
          (t: { session: unknown; id: string }) => !t.session && tables.some((x) => x.id === t.id),
        );
        if (!free) continue;
        const s = await play(w, free.id, p.id, 10 + rand(60));
        const use = rand(2) === 1;
        const total = (await preview(w, s.id, use)).preview.totalPaise;
        const res = await close(
          w,
          s.id,
          total ? [{ method: "cash", amountPaise: total }] : [],
          use,
        );
        expect(res.status).toBe(201);
        closed.push(res.body.bill.id);
      } else if (op === 2 && closed.length) {
        const [id] = closed.splice(rand(closed.length), 1);
        await a.post(`/api/v1/bills/${id}/reopen`, { reason: "random check" });
      } else if (op === 3) {
        await a.post(`/api/v1/customers/${p.id}/membership/adjustments`, {
          deltaMinutes: 5 + rand(20),
          reason: "random check",
        });
      }
    }
    const lots = await q<{ granted: number; remaining: number; used: number }>(
      sql`select l.minutes_granted as granted, l.minutes_remaining as remaining,
          coalesce((select sum(u.minutes_used) from free_minute_usages u where u.lot_id = l.id and u.restored_at is null), 0)::int as used
          from free_minute_lots l`,
    );
    expect(lots.length).toBeGreaterThan(0);
    for (const l of lots) {
      expect(l.remaining).toBeGreaterThanOrEqual(0);
      expect(l.remaining).toBeLessThanOrEqual(l.granted);
      expect(l.granted - l.remaining).toBe(Number(l.used));
    }
  });
});
