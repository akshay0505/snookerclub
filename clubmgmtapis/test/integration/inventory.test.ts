import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sessionsRepo } from "../../src/modules/sessions/sessions.repo.js";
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

async function stock(productId: string) {
  const r = await ctx.db.execute<{ q: number }>(
    sql`select coalesce((select quantity from product_stock where product_id = ${productId}), 0)::int as q`,
  );
  return Number(r.rows[0]!.q);
}
async function opening(a: Client, productId: string, quantity: number) {
  const res = await a.post("/api/v1/stock/opening", { counts: [{ productId, quantity }] });
  expect(res.status).toBe(200);
}
async function startSession(c: Client, tableId: string) {
  return (await c.post("/api/v1/sessions", { tableId })).body.session as {
    id: string;
    version: number;
  };
}
async function addSessionItem(c: Client, sessionId: string, productId: string, quantity = 1) {
  return c.post(`/api/v1/sessions/${sessionId}/items`, { productId, quantity });
}

describe("purchases", () => {
  it("5 boxes of 20 add exactly 100 units and set the unit cost; a replay adds once", async () => {
    const a = await loginAs(ctx.app, "boss");
    await a.patch(`/api/v1/products/${m.water.id}`, { unitsPerBox: 20 });
    const key = newKey();
    const body = {
      productId: m.water.id,
      boxes: 5,
      costPerBoxPaise: 25_000,
      note: "Sharma Traders",
    };
    const res = await a.postIdem("/api/v1/stock/purchases", key, body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      quantity: 100,
      purchase: { totalUnits: 100, unitsPerBox: 20, unitCostPaise: 1_250 },
    });
    expect(
      (await a.postIdem("/api/v1/stock/purchases", key, body)).headers["idempotent-replayed"],
    ).toBe("true");
    expect(await stock(m.water.id)).toBe(100);

    const product = (await a.get("/api/v1/products")).body.items.find(
      (p: { id: string }) => p.id === m.water.id,
    );
    expect(product).toMatchObject({
      costPricePaise: 1_250,
      availableQuantity: 100,
      unitsPerBox: 20,
    });

    const list = (await a.get(`/api/v1/stock/purchases?productId=${m.water.id}`)).body.items;
    expect(list).toEqual([
      expect.objectContaining({
        boxes: 5,
        totalUnits: 100,
        note: "Sharma Traders",
        createdByName: "boss",
      }),
    ]);
  });

  it("a product bought one at a time (units per box = 1) needs no special case", async () => {
    const a = await loginAs(ctx.app, "boss");
    await a.postIdem("/api/v1/stock/purchases", newKey(), {
      productId: m.cola.id,
      boxes: 3,
      costPerBoxPaise: 2_800,
    });
    expect(await stock(m.cola.id)).toBe(3);
  });

  it("refuses products that do not track stock", async () => {
    const a = await loginAs(ctx.app, "boss");
    await a.patch(`/api/v1/products/${m.cola.id}`, { trackStock: false });
    const res = await a.postIdem("/api/v1/stock/purchases", newKey(), {
      productId: m.cola.id,
      boxes: 1,
      costPerBoxPaise: 1,
    });
    expect(res.body.error.code).toBe("STOCK_NOT_TRACKED");
  });
});

describe("sales move stock", () => {
  it("adding then removing a session item leaves stock unchanged", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    const s = await startSession(w, m.t1.id);
    const item = (await addSessionItem(w, s.id, m.water.id, 2)).body.session.items[0];
    expect(await stock(m.water.id)).toBe(8);
    await w.delete(`/api/v1/sessions/${s.id}/items/${item.id}`);
    expect(await stock(m.water.id)).toBe(10);
  });

  it("a counter sale of 3 reduces stock by 3; reopening that bill restores it", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    const sale = await w.postIdem("/api/v1/counter-sales", newKey(), {
      items: [{ productId: m.water.id, quantity: 3 }],
      payments: [{ method: "cash", amountPaise: 6_000 }],
    });
    expect(await stock(m.water.id)).toBe(7);
    await a.post(`/api/v1/bills/${sale.body.bill.id}/reopen`, { reason: "Returned" });
    expect(await stock(m.water.id)).toBe(10);
  });

  it("voiding a session restores its items' stock", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    await opening(a, m.cola.id, 10);
    const s = await startSession(w, m.t1.id);
    await addSessionItem(w, s.id, m.water.id, 2);
    await addSessionItem(w, s.id, m.cola.id, 1);
    expect([await stock(m.water.id), await stock(m.cola.id)]).toEqual([8, 9]);
    await a.post(`/api/v1/sessions/${s.id}/void`, { reason: "Wrong table" });
    expect([await stock(m.water.id), await stock(m.cola.id)]).toEqual([10, 10]);
  });

  it("reopening a session bill keeps the items' stock out; a corrected item comes back; closing again changes nothing", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    const s = await startSession(w, m.t1.id);
    await addSessionItem(w, s.id, m.water.id, 1);
    const extra = (await addSessionItem(w, s.id, m.water.id, 2)).body.session.items[1];
    ctx.clock.advanceMinutes(60);
    let v = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.version;
    const bill = (
      await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
        version: v,
        payments: [{ method: "cash", amountPaise: 36_000 }],
      })
    ).body.bill;
    expect(await stock(m.water.id)).toBe(7);

    await a.post(`/api/v1/bills/${bill.id}/reopen`, { reason: "Charged an extra 2 waters" });
    expect(await stock(m.water.id)).toBe(7);
    await w.delete(`/api/v1/sessions/${s.id}/items/${extra.id}`);
    expect(await stock(m.water.id)).toBe(9);
    v = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.version;
    expect(
      (
        await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
          version: v,
          payments: [{ method: "cash", amountPaise: 32_000 }],
        })
      ).status,
    ).toBe(201);
    expect(await stock(m.water.id)).toBe(9);
  });

  it("removing an item sold before stock tracking began does not inflate stock", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    const s = await startSession(w, m.t1.id);
    // An item from before Phase 2: it exists with no stock movement.
    const old = await sessionsRepo.insertItem(ctx.db, {
      sessionId: s.id,
      productId: m.water.id,
      productName: "Water",
      quantity: 4,
      unitPricePaise: 2_000,
    });
    await opening(a, m.water.id, 10);
    await w.delete(`/api/v1/sessions/${s.id}/items/${old.id}`);
    expect(await stock(m.water.id)).toBe(10);
  });

  it("tabs: add deducts, remove and cancel return; moving to a table keeps stock; the table then owns it", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    const tab = (
      await w.post("/api/v1/counter-tabs", {
        customerName: "Arjun",
        items: [{ productId: m.water.id, quantity: 2 }],
      })
    ).body.tab;
    const added = (
      await w.post(`/api/v1/counter-tabs/${tab.id}/items`, { productId: m.water.id, quantity: 1 })
    ).body.tab;
    expect(await stock(m.water.id)).toBe(7);
    await w.delete(`/api/v1/counter-tabs/${tab.id}/items/${added.items[1].id}`);
    expect(await stock(m.water.id)).toBe(8);

    const s = await startSession(w, m.t1.id);
    await w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, { sessionId: s.id });
    expect(await stock(m.water.id)).toBe(8);
    const moved = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.items[0];
    await w.delete(`/api/v1/sessions/${s.id}/items/${moved.id}`);
    expect(await stock(m.water.id)).toBe(10);

    const other = (
      await w.post("/api/v1/counter-tabs", {
        customerName: "Bala",
        items: [{ productId: m.water.id, quantity: 3 }],
      })
    ).body.tab;
    expect(await stock(m.water.id)).toBe(7);
    await a.post(`/api/v1/counter-tabs/${other.id}/cancel`, { reason: "Changed mind" });
    expect(await stock(m.water.id)).toBe(10);
  });

  it("untracked products never move stock", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await a.patch(`/api/v1/products/${m.cola.id}`, { trackStock: false });
    await a.patch("/api/v1/settings", { allowNegativeStock: false });
    const s = await startSession(w, m.t1.id);
    expect((await addSessionItem(w, s.id, m.cola.id, 5)).status).toBe(201);
    const n = await ctx.db.execute<{ n: string }>(
      sql`select count(*) as n from stock_movements where product_id = ${m.cola.id}`,
    );
    expect(Number(n.rows[0]!.n)).toBe(0);
  });
});

describe("negative stock", () => {
  it("is allowed with a warning status by default", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await startSession(w, m.t1.id);
    expect((await addSessionItem(w, s.id, m.water.id, 2)).status).toBe(201);
    const water = (await w.get("/api/v1/products")).body.items.find(
      (p: { id: string }) => p.id === m.water.id,
    );
    expect(water).toMatchObject({ availableQuantity: -2, stockStatus: "out" });
  });

  it("blocking mode refuses a sale beyond stock with 422 and the available quantity, everywhere", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await a.patch("/api/v1/settings", { allowNegativeStock: false });
    expect((await a.get("/api/v1/settings")).body.settings.allowNegativeStock).toBe(false);
    await opening(a, m.water.id, 3);
    const s = await startSession(w, m.t1.id);

    const tooMany = await addSessionItem(w, s.id, m.water.id, 4);
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error).toMatchObject({
      code: "INSUFFICIENT_STOCK",
      details: { availableQuantity: 3, productName: "Water" },
    });
    expect((await addSessionItem(w, s.id, m.water.id, 3)).status).toBe(201); // exactly to zero is fine
    const counter = await w.postIdem("/api/v1/counter-sales", newKey(), {
      items: [{ productId: m.water.id, quantity: 1 }],
      payments: [{ method: "cash", amountPaise: 2_000 }],
    });
    expect(counter.body.error.code).toBe("INSUFFICIENT_STOCK");
    expect(
      (
        await w.post("/api/v1/counter-tabs", {
          customerName: "X",
          items: [{ productId: m.water.id, quantity: 1 }],
        })
      ).body.error.code,
    ).toBe("INSUFFICIENT_STOCK");
    // Nothing half-saved: the refused counter sale made no bill and the refused tab does not exist.
    expect(
      Number(
        (await ctx.db.execute<{ n: string }>(sql`select count(*) as n from bills`)).rows[0]!.n,
      ),
    ).toBe(0);
    expect((await w.get("/api/v1/counter-tabs")).body.items).toHaveLength(0);
    expect(await stock(m.water.id)).toBe(0);
  });

  it("parallel adds in blocking mode never oversell", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await a.patch("/api/v1/settings", { allowNegativeStock: false });
    await opening(a, m.water.id, 5);
    const s1 = await startSession(w, m.t1.id);
    const s2 = await startSession(w, m.t2.id);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => addSessionItem(w, i % 2 ? s1.id : s2.id, m.water.id, 1)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 422)).toHaveLength(5);
    expect(await stock(m.water.id)).toBe(0);
  });
});

describe("opening, adjustments, history", () => {
  it("opening is one-time unless confirmed with a reason, and then sets the exact count", async () => {
    const a = await loginAs(ctx.app, "boss");
    const res = await a.post("/api/v1/stock/opening", {
      counts: [
        { productId: m.water.id, quantity: 24 },
        { productId: m.cola.id, quantity: 12 },
      ],
    });
    expect(res.body).toEqual({ updated: 2 });
    const again = await a.post("/api/v1/stock/opening", {
      counts: [{ productId: m.water.id, quantity: 30 }],
    });
    expect(again.body.error).toMatchObject({
      code: "STOCK_ALREADY_SET",
      details: { productIds: [m.water.id] },
    });
    expect(
      (
        await a.post("/api/v1/stock/opening", {
          counts: [{ productId: m.water.id, quantity: 30 }],
          force: true,
        })
      ).body.error.code,
    ).toBe("REASON_REQUIRED");
    expect(
      (
        await a.post("/api/v1/stock/opening", {
          counts: [{ productId: m.water.id, quantity: 20 }],
          force: true,
          reason: "Recount on Monday",
        })
      ).status,
    ).toBe(200);
    expect(await stock(m.water.id)).toBe(20);
    const audit = (await a.get("/api/v1/audit-logs?entityType=stock")).body.items[0];
    expect(audit).toMatchObject({
      action: "stock.opening",
      reason: "Recount on Monday",
      after: { counts: [{ productName: "Water", before: 24, counted: 20 }] },
    });
  });

  it("adjustments need a reason, are audited, and show in the history with a running balance", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 10);
    expect(
      (await a.post("/api/v1/stock/adjustments", { productId: m.water.id, quantityDelta: -2 }))
        .status,
    ).toBe(400);
    expect(
      (
        await a.post("/api/v1/stock/adjustments", {
          productId: m.water.id,
          quantityDelta: 0,
          reason: "nothing",
        })
      ).status,
    ).toBe(400);
    const adj = await a.post("/api/v1/stock/adjustments", {
      productId: m.water.id,
      quantityDelta: -2,
      reason: "Two bottles broken",
    });
    expect(adj.body).toEqual({ productId: m.water.id, quantity: 8 });
    const s = await startSession(w, m.t1.id);
    await addSessionItem(w, s.id, m.water.id, 3);

    const hist = (await a.get(`/api/v1/stock/movements?productId=${m.water.id}`)).body;
    expect(hist.quantity).toBe(5);
    expect(
      hist.items.map((x: { reason: string; quantityDelta: number; balanceAfter: number }) => [
        x.reason,
        x.quantityDelta,
        x.balanceAfter,
      ]),
    ).toEqual([
      ["sale", -3, 5],
      ["adjustment", -2, 8],
      ["opening", 10, 10],
    ]);
    expect(hist.items[0]).toMatchObject({ createdByName: "ravi", refType: "session_item" });
    expect(hist.items[1]).toMatchObject({ note: "Two bottles broken", createdByName: "boss" });

    const audit = (await a.get(`/api/v1/audit-logs?entityType=product&entityId=${m.water.id}`)).body
      .items[0];
    expect(audit).toMatchObject({
      action: "stock.adjustment",
      reason: "Two bottles broken",
      userName: "boss",
    });
  });

  it("the low-stock list shows products at or below their level, and negative ones", async () => {
    const a = await loginAs(ctx.app, "boss");
    await a.patch(`/api/v1/products/${m.water.id}`, { lowStockLevel: 5 });
    await a.patch(`/api/v1/products/${m.cola.id}`, { lowStockLevel: 5 });
    await a.post("/api/v1/stock/opening", {
      counts: [
        { productId: m.water.id, quantity: 5 },
        { productId: m.cola.id, quantity: 6 },
      ],
    });
    let low = (await a.get("/api/v1/inventory/low-stock")).body.items;
    expect(low.map((p: { name: string; status: string }) => [p.name, p.status])).toEqual([
      ["Water", "low"],
    ]);
    await a.post("/api/v1/stock/adjustments", {
      productId: m.cola.id,
      quantityDelta: -7,
      reason: "Expired stock",
    });
    low = (await a.get("/api/v1/inventory/low-stock")).body.items;
    expect(
      low.map((p: { name: string; status: string; quantity: number }) => [
        p.name,
        p.status,
        p.quantity,
      ]),
    ).toEqual([
      ["Water", "low", 5],
      ["Cola", "out", -1],
    ]);
    const inv = (await a.get("/api/v1/inventory")).body.items;
    expect(inv[0]).toMatchObject({
      name: "Water",
      quantity: 5,
      lowStockLevel: 5,
      lastPurchase: null,
    });
  });
});

describe("worker access", () => {
  it("workers see available counts but no cost, box size or low level, and cannot use stock admin", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.water.id, 4);
    const water = (await w.get("/api/v1/products")).body.items.find(
      (p: { id: string }) => p.id === m.water.id,
    );
    expect(water).toMatchObject({ availableQuantity: 4, stockStatus: "ok", trackStock: true });
    for (const k of ["costPricePaise", "unitsPerBox", "lowStockLevel"])
      expect(water).not.toHaveProperty(k);

    const calls = [
      w.get("/api/v1/inventory"),
      w.get("/api/v1/inventory/low-stock"),
      w.get("/api/v1/stock/purchases"),
      w.get(`/api/v1/stock/movements?productId=${m.water.id}`),
      w.postIdem("/api/v1/stock/purchases", newKey(), {
        productId: m.water.id,
        boxes: 1,
        costPerBoxPaise: 1,
      }),
      w.post("/api/v1/stock/opening", { counts: [{ productId: m.water.id, quantity: 1 }] }),
      w.post("/api/v1/stock/adjustments", {
        productId: m.water.id,
        quantityDelta: 1,
        reason: "free",
      }),
      w.patch("/api/v1/settings", { allowNegativeStock: false }),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(403);
  });
});

describe("ledger invariants", () => {
  it("ten parallel item adds give ten movements and the right total", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    await opening(a, m.cola.id, 50);
    const s = await startSession(w, m.t1.id);
    const res = await Promise.all(
      Array.from({ length: 10 }, () => addSessionItem(w, s.id, m.cola.id, 1)),
    );
    for (const r of res) expect(r.status).toBe(201);
    const n = await ctx.db.execute<{ n: string }>(
      sql`select count(*) as n from stock_movements where reason = 'sale' and product_id = ${m.cola.id}`,
    );
    expect(Number(n.rows[0]!.n)).toBe(10);
    expect(await stock(m.cola.id)).toBe(40);
  });

  it("for a random sequence of operations, stock = opening + purchases − sales + reversals + adjustments = what is really out", async () => {
    const a = await loginAs(ctx.app, "boss");
    const w = await loginAs(ctx.app, "ravi");
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const products = [m.water.id, m.cola.id];
    const expected = new Map(products.map((p) => [p, 0]));
    const bump = (p: string, d: number) => expected.set(p, expected.get(p)! + d);

    await a.post("/api/v1/stock/opening", {
      counts: products.map((productId) => ({ productId, quantity: 20 })),
    });
    products.forEach((p) => bump(p, 20));
    const s1 = await startSession(w, m.t1.id);
    const s2 = await startSession(w, m.t2.id);
    const tab = (await w.post("/api/v1/counter-tabs", { customerName: "Rand" })).body.tab;
    const onOrders: {
      kind: "session" | "tab";
      orderId: string;
      itemId: string;
      productId: string;
      qty: number;
    }[] = [];

    for (let i = 0; i < 40; i++) {
      const p = products[rand(2)]!;
      const qty = 1 + rand(3);
      const op = rand(6);
      if (op === 0 || op === 1) {
        const sid = op === 0 ? s1.id : s2.id;
        const items = (await addSessionItem(w, sid, p, qty)).body.session.items as { id: string }[];
        onOrders.push({
          kind: "session",
          orderId: sid,
          itemId: items.at(-1)!.id,
          productId: p,
          qty,
        });
        bump(p, -qty);
      } else if (op === 2) {
        const items = (
          await w.post(`/api/v1/counter-tabs/${tab.id}/items`, { productId: p, quantity: qty })
        ).body.tab.items as { id: string }[];
        onOrders.push({
          kind: "tab",
          orderId: tab.id,
          itemId: items.at(-1)!.id,
          productId: p,
          qty,
        });
        bump(p, -qty);
      } else if (op === 3 && onOrders.length) {
        const [x] = onOrders.splice(rand(onOrders.length), 1);
        const path =
          x!.kind === "session"
            ? `/api/v1/sessions/${x!.orderId}/items/${x!.itemId}`
            : `/api/v1/counter-tabs/${x!.orderId}/items/${x!.itemId}`;
        expect((await w.delete(path)).status).toBe(200);
        bump(x!.productId, x!.qty);
      } else if (op === 4) {
        await w.postIdem("/api/v1/counter-sales", newKey(), {
          items: [{ productId: p, quantity: qty }],
          payments: [{ method: "cash", amountPaise: qty * (p === m.water.id ? 2_000 : 4_000) }],
        });
        bump(p, -qty);
      } else {
        const d = rand(2) ? qty : -qty;
        await a.post("/api/v1/stock/adjustments", {
          productId: p,
          quantityDelta: d,
          reason: "random check",
        });
        bump(p, d);
      }
    }

    for (const p of products) {
      const byReason = await ctx.db.execute<{ reason: string; total: number }>(
        sql`select reason, sum(quantity_delta)::int as total from stock_movements where product_id = ${p} group by reason`,
      );
      const sum = byReason.rows.reduce((acc, r) => acc + Number(r.total), 0);
      expect(await stock(p)).toBe(sum);
      expect(await stock(p)).toBe(expected.get(p));
    }
  });
});
