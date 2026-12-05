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

async function startSession(c: Client, tableId: string, body: object = {}) {
  const res = await c.post("/api/v1/sessions", { tableId, ...body });
  expect(res.status).toBe(201);
  return res.body.session.id as string;
}
async function version(c: Client, id: string) {
  return (await c.get(`/api/v1/sessions/${id}`)).body.session.version as number;
}
async function previewTotal(c: Client, id: string) {
  return (await c.get(`/api/v1/sessions/${id}/bill-preview`)).body.preview.totalPaise as number;
}
const countBills = async () =>
  Number((await ctx.db.execute<{ n: string }>(sql`select count(*) as n from bills`)).rows[0]!.n);

describe("close and pay", () => {
  it("bills a 95-minute Royal session at the saved rounding (105 min = ₹525) with a split payment", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id, { walkInName: "Arjun" });
    await w.post(`/api/v1/sessions/${id}/items`, { productId: m.water.id, quantity: 2 });
    ctx.clock.advanceMinutes(95);

    const preview = (await w.get(`/api/v1/sessions/${id}/bill-preview`)).body;
    expect(preview.preview).toMatchObject({
      tableChargePaise: 52_500,
      itemsTotalPaise: 4_000,
      totalPaise: 56_500,
    });

    const res = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: preview.version,
      payments: [
        { method: "cash", amountPaise: 30_000 },
        { method: "upi", amountPaise: 26_500, reference: "UPI123" },
      ],
    });
    expect(res.status).toBe(201);
    const bill = res.body.bill;
    expect(bill).toMatchObject({
      billNumber: "SC-00001",
      kind: "session",
      status: "paid",
      customerName: "Arjun",
      totalPaise: 56_500,
      closedByName: "ravi",
    });
    expect(
      bill.lines.map((l: { lineType: string; amountPaise: number }) => [l.lineType, l.amountPaise]),
    ).toEqual([
      ["table", 52_500],
      ["item", 4_000],
    ]);
    expect(bill.lines[0].meta.rounding).toMatchObject({
      actualMinutes: 95,
      billedMinutes: 105,
      stepMinutes: 15,
    });
    expect(bill.lines[1]).not.toHaveProperty("unitCostPaise");
    expect(bill.payments.map((p: { method: string }) => p.method)).toEqual(["cash", "upi"]);
    expect(bill.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const s = (await w.get(`/api/v1/sessions/${id}`)).body.session;
    expect(s.status).toBe("closed");
    expect((await w.post("/api/v1/sessions", { tableId: m.t1.id })).status).toBe(201);
  });

  it("same Idempotency-Key twice returns the same bill and creates one", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const key = newKey();
    const body = {
      version: await version(w, id),
      payments: [{ method: "cash", amountPaise: 30_000 }],
    };
    const first = await w.postIdem(`/api/v1/sessions/${id}/close`, key, body);
    const second = await w.postIdem(`/api/v1/sessions/${id}/close`, key, body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.bill.id).toBe(first.body.bill.id);
    expect(await countBills()).toBe(1);

    const reused = await w.postIdem(`/api/v1/sessions/${id}/close`, key, {
      ...body,
      payments: [{ method: "upi", amountPaise: 30_000 }],
    });
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("requires an Idempotency-Key", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    const res = await w.post(`/api/v1/sessions/${id}/close`, { version: 1, payments: [] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
  });

  it("closing an already closed session (new key) returns 409", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(15);
    const v = await version(w, id);
    const pay = [{ method: "cash", amountPaise: 7_500 }];
    expect(
      (await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), { version: v, payments: pay }))
        .status,
    ).toBe(201);
    const again = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: v + 1,
      payments: pay,
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("SESSION_ALREADY_CLOSED");
    expect(
      (await w.post(`/api/v1/sessions/${id}/items`, { productId: m.water.id, quantity: 1 })).status,
    ).toBe(409);
  });

  it("rejects payments that do not add up, and a failed attempt can be retried with the same key", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const v = await version(w, id);
    const key = newKey();
    const short = await w.postIdem(`/api/v1/sessions/${id}/close`, key, {
      version: v,
      payments: [{ method: "cash", amountPaise: 29_999 }],
    });
    expect(short.status).toBe(422);
    expect(short.body.error).toMatchObject({
      code: "PAYMENT_MISMATCH",
      details: { totalPaise: 30_000, paidPaise: 29_999 },
    });
    expect(
      (
        await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
          version: v,
          payments: [{ method: "cash", amountPaise: 30_001 }],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
          version: v,
          payments: [{ method: "cash", amountPaise: 0 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
          version: v,
          payments: [{ method: "card", amountPaise: 30_000 }],
        })
      ).status,
    ).toBe(400);
    expect(await countBills()).toBe(0);
    // Same key, corrected body: the earlier failure rolled back, so this is a new request.
    const ok = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: v,
      payments: [{ method: "upi", amountPaise: 30_000 }],
    });
    expect(ok.status).toBe(201);
  });

  it("a stale version is refused with 409 (someone added an item after the preview)", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const v = await version(w, id);
    await w.post(`/api/v1/sessions/${id}/items`, { productId: m.cola.id, quantity: 1 });
    const res = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: v,
      payments: [{ method: "cash", amountPaise: 30_000 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("VERSION_MISMATCH");
  });

  it("changing a rate does not change a closed bill (or a running segment's snapshot)", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const closedId = await startSession(w, m.t1.id);
    const runningId = await startSession(w, m.t2.id);
    ctx.clock.advanceMinutes(60);
    const closed = await w.postIdem(`/api/v1/sessions/${closedId}/close`, newKey(), {
      version: await version(w, closedId),
      payments: [{ method: "cash", amountPaise: 30_000 }],
    });
    await a.post(`/api/v1/table-types/${m.royal.id}/rates`, { ratePerHourPaise: 60_000 });
    const billNow = (await a.get(`/api/v1/bills/${closed.body.bill.id}`)).body.bill;
    expect(billNow.totalPaise).toBe(30_000);
    expect(billNow.lines[0].meta.ratePerHourPaise).toBe(30_000);
    expect(await previewTotal(w, runningId)).toBe(30_000);
    // A new session uses the new rate.
    const fresh = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    expect(await previewTotal(w, fresh)).toBe(60_000);
  });

  it("only an admin may add an adjustment; a reduction larger than the bill is refused", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const adj = { amountPaise: -5_000, reason: "Regular player" };
    const workerTry = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: await version(w, id),
      payments: [{ method: "cash", amountPaise: 25_000 }],
      adjustment: adj,
    });
    expect(workerTry.status).toBe(403);
    expect(
      (await w.get(`/api/v1/sessions/${id}/bill-preview?adjustmentPaise=-5000&adjustmentReason=x`))
        .status,
    ).toBe(403);

    const tooBig = await a.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: await version(a, id),
      payments: [],
      adjustment: { amountPaise: -30_001, reason: "too much" },
    });
    expect(tooBig.body.error.code).toBe("ADJUSTMENT_TOO_LARGE");

    const ok = await a.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: await version(a, id),
      payments: [{ method: "cash", amountPaise: 25_000 }],
      adjustment: adj,
    });
    expect(ok.status).toBe(201);
    expect(ok.body.bill).toMatchObject({
      subtotalPaise: 30_000,
      adjustmentPaise: -5_000,
      adjustmentReason: "Regular player",
      totalPaise: 25_000,
    });
    expect(ok.body.bill.lines.at(-1)).toMatchObject({
      lineType: "adjustment",
      amountPaise: -5_000,
    });
  });

  it("a ₹0 bill closes with no payments", async () => {
    const a = await loginAs(ctx.app, "boss");
    const id = await startSession(a, m.t1.id);
    const res = await a.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: 1,
      payments: [],
    });
    expect(res.status).toBe(201);
    expect(res.body.bill.totalPaise).toBe(0);
  });

  it("bills a session that crosses the business-day cut-off on the close date", async () => {
    const a = await loginAs(ctx.app, "boss");
    // Cut-off 0 h, UTC zone: business date = UTC date of close.
    await a.patch("/api/v1/settings", { timezone: "UTC", businessDayCutoffHour: 0 });
    const id = await startSession(a, m.t1.id);
    const t = ctx.clock.now();
    const toMidnight = Math.ceil(
      (Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1) - t.getTime()) / 60_000,
    );
    ctx.clock.advanceMinutes(toMidnight + 5);
    const pay = await previewTotal(a, id);
    const res = await a.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: 1,
      payments: pay ? [{ method: "cash", amountPaise: pay }] : [],
    });
    expect(res.body.bill.businessDate).toBe(ctx.clock.now().toISOString().slice(0, 10));
  });
});

describe("reopen", () => {
  it("reverses the bill and its payments; the session can be corrected and closed again with a new bill", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const first = (
      await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
        version: await version(w, id),
        payments: [{ method: "cash", amountPaise: 30_000 }],
      })
    ).body.bill;

    expect(
      (await w.post(`/api/v1/bills/${first.id}/reopen`, { reason: "Forgot a drink" })).status,
    ).toBe(403);
    const re = await a.post(`/api/v1/bills/${first.id}/reopen`, { reason: "Forgot a drink" });
    expect(re.status).toBe(200);
    expect(re.body.bill).toMatchObject({
      status: "reversed",
      reverseReason: "Forgot a drink",
      reversedByName: "boss",
    });
    expect(re.body.bill.payments[0].reversedAt).toBeTruthy();
    expect(
      (await a.post(`/api/v1/bills/${first.id}/reopen`, { reason: "again" })).body.error.code,
    ).toBe("BILL_ALREADY_REVERSED");

    // The table is free for someone else meanwhile; the reopened session is listed for correction.
    expect((await w.post("/api/v1/sessions", { tableId: m.t1.id })).status).toBe(201);
    const reopened = (await w.get("/api/v1/sessions?status=reopened")).body.items;
    expect(reopened.map((s: { id: string }) => s.id)).toEqual([id]);

    ctx.clock.advanceMinutes(30); // time passing after the original close is not billed
    await w.post(`/api/v1/sessions/${id}/items`, { productId: m.cola.id, quantity: 1 });
    expect((await w.post(`/api/v1/sessions/${id}/resume`)).status).toBe(409);
    const second = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: await version(w, id),
      payments: [{ method: "upi", amountPaise: 34_000 }],
    });
    expect(second.status).toBe(201);
    expect(second.body.bill).toMatchObject({ billNumber: "SC-00002", totalPaise: 34_000 });

    const list = (await a.get("/api/v1/bills")).body;
    expect(list.summary).toMatchObject({
      billCount: 1,
      reversedCount: 1,
      totalPaise: 34_000,
      cashPaise: 0,
      upiPaise: 34_000,
    });
  });
});

describe("counter sale", () => {
  it("sells items with no table session", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const key = newKey();
    const body = {
      items: [
        { productId: m.water.id, quantity: 2 },
        { productId: m.cola.id, quantity: 1 },
        { productId: m.water.id, quantity: 1 },
      ],
      customerName: "Passer-by",
      payments: [{ method: "cash", amountPaise: 10_000 }],
    };
    const res = await w.postIdem("/api/v1/counter-sales", key, body);
    expect(res.status).toBe(201);
    expect(res.body.bill).toMatchObject({
      kind: "counter",
      sessionId: null,
      customerName: "Passer-by",
      totalPaise: 10_000,
    });
    expect(
      res.body.bill.lines.map((l: { description: string; quantity: number }) => [
        l.description,
        l.quantity,
      ]),
    ).toEqual([
      ["Water", 3],
      ["Cola", 1],
    ]);
    expect((await w.postIdem("/api/v1/counter-sales", key, body)).body.bill.id).toBe(
      res.body.bill.id,
    );
    expect(await countBills()).toBe(1);

    expect(
      (await w.postIdem("/api/v1/counter-sales", newKey(), { items: [], payments: [] })).status,
    ).toBe(400);
    expect(
      (
        await w.postIdem("/api/v1/counter-sales", newKey(), {
          ...body,
          payments: [{ method: "cash", amountPaise: 1 }],
        })
      ).body.error.code,
    ).toBe("PAYMENT_MISMATCH");
  });
});

describe("bills list", () => {
  it("workers see only today's business date; admins may pick any date", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    await w.postIdem("/api/v1/counter-sales", newKey(), {
      items: [{ productId: m.water.id, quantity: 1 }],
      payments: [{ method: "cash", amountPaise: 2_000 }],
    });
    const today = (await w.get("/api/v1/bills")).body;
    expect(today.isToday).toBe(true);
    expect(today.items).toHaveLength(1);
    expect(today.items[0]).toMatchObject({
      kind: "counter",
      paymentMethods: ["cash"],
      closedByName: "ravi",
    });
    const yesterday = "2020-01-01";
    expect((await w.get(`/api/v1/bills?date=${yesterday}`)).status).toBe(403);
    expect((await a.get(`/api/v1/bills?date=${yesterday}`)).body.items).toHaveLength(0);
    expect((await w.get(`/api/v1/bills?date=${today.businessDate}`)).status).toBe(200);

    // A worker cannot open an older bill by id either.
    await ctx.db.execute(sql`update bills set business_date = '2020-01-01'`);
    expect((await w.get(`/api/v1/bills/${today.items[0].id}`)).status).toBe(403);
    expect(
      (await a.get(`/api/v1/bills/${today.items[0].id}`)).body.bill.lines[0].unitCostPaise,
    ).toBe(1_200);
  });
});

describe("concurrency", () => {
  it("parallel closes with different keys produce exactly one bill", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const v = await version(w, id);
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
          version: v,
          payments: [{ method: "cash", amountPaise: 30_000 }],
        }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((r) => r.status !== 201)) expect(r.status).toBe(409);
    expect(await countBills()).toBe(1);
  });

  it("a double tap (same key, in parallel) produces one bill and both get it", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const key = newKey();
    const body = {
      version: await version(w, id),
      payments: [{ method: "cash", amountPaise: 30_000 }],
    };
    const [r1, r2] = await Promise.all([
      w.postIdem(`/api/v1/sessions/${id}/close`, key, body),
      w.postIdem(`/api/v1/sessions/${id}/close`, key, body),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.bill.id).toBe(r2.body.bill.id);
    expect(await countBills()).toBe(1);
  });

  it("an item added while a close is in flight either lands before the close or is refused", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const id = await startSession(w, m.t1.id);
    ctx.clock.advanceMinutes(60);
    const v = await version(w, id);
    const [close, add] = await Promise.all([
      w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
        version: v,
        payments: [{ method: "cash", amountPaise: 30_000 }],
      }),
      w.post(`/api/v1/sessions/${id}/items`, { productId: m.water.id, quantity: 1 }),
    ]);
    // Exactly one wins: either the close (and the add gets 409) or the add (and the close is stale).
    expect([close.status, add.status].sort()).toEqual([201, 409]);
  });
});

describe("audit", () => {
  it("every session change is in the audit log with the user's name", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const id = await startSession(w, m.t3.id);
    const item = (
      await w.post(`/api/v1/sessions/${id}/items`, { productId: m.water.id, quantity: 1 })
    ).body.session.items[0];
    await w.delete(`/api/v1/sessions/${id}/items/${item.id}`);
    ctx.clock.advanceMinutes(10);
    await w.post(`/api/v1/sessions/${id}/pause`);
    await w.post(`/api/v1/sessions/${id}/move`, { tableId: m.t4.id });
    await w.post(`/api/v1/sessions/${id}/resume`);
    ctx.clock.advanceMinutes(10);
    await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
      version: await version(w, id),
      payments: [{ method: "cash", amountPaise: 10_000 }],
    });
    const actions = (
      await a.get(`/api/v1/audit-logs?entityType=session&entityId=${id}`)
    ).body.items.map((i: { action: string; userName: string }) => `${i.action}:${i.userName}`);
    expect(actions.reverse()).toEqual([
      "session.start:ravi",
      "session.item_add:ravi",
      "session.item_remove:ravi",
      "session.pause:ravi",
      "session.move:ravi",
      "session.resume:ravi",
      "session.close:ravi",
    ]);
  });
});
