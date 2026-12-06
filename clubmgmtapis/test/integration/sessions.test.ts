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
async function start(c: Client, tableId: string, body: object = {}) {
  const res = await c.post("/api/v1/sessions", { tableId, ...body });
  expect(res.status).toBe(201);
  return res.body.session as { id: string; version: number };
}

describe("starting", () => {
  it("starts a session with a rate snapshot, and a busy table returns 409", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id, { walkInName: "Rohit" });
    const detail = (await w.get(`/api/v1/sessions/${s.id}`)).body;
    expect(detail.serverNow).toBeTruthy();
    expect(detail.session).toMatchObject({
      status: "open",
      customerName: "Rohit",
      tableName: "Table 1",
      version: 1,
    });
    expect(detail.session.segments).toEqual([
      expect.objectContaining({ tableName: "Table 1", ratePerHourPaise: 30_000, endedAt: null }),
    ]);

    const busy = await w.post("/api/v1/sessions", { tableId: m.t1.id });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe("TABLE_BUSY");
  });

  it("the database refuses two live sessions on one table even if the service check is skipped", async () => {
    const w = await loginAs(ctx.app, "ravi");
    await start(w, m.t1.id);
    await expect(
      ctx.db.execute(
        sql`insert into sessions (table_id, status, started_at) values (${m.t1.id}, 'paused', now())`,
      ),
    ).rejects.toThrow();
  });

  it("parallel starts on one table create exactly one session", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => w.post("/api/v1/sessions", { tableId: m.t2.id })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  it("a start earlier than the first rate uses that first rate instead of failing", async () => {
    const w = await loginAs(ctx.app, "ravi");
    await ctx.db.execute(sql`update table_type_rates set effective_from = now()`);
    const earlier = new Date(ctx.clock.now().getTime() - 45 * 60_000).toISOString();
    const res = await w.post("/api/v1/sessions", { tableId: m.t1.id, startedAt: earlier });
    expect(res.status).toBe(201);
    expect(res.body.session.segments[0].ratePerHourPaise).toBe(30_000);
  });

  it("accepts a corrected (earlier) start time but not a future one", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const earlier = new Date(ctx.clock.now().getTime() - 20 * 60_000).toISOString();
    const s = await start(w, m.t1.id, { startedAt: earlier });
    expect((await w.get(`/api/v1/sessions/${s.id}`)).body.session.estimate.time.actualMinutes).toBe(
      20,
    );
    const future = new Date(ctx.clock.now().getTime() + 10 * 60_000).toISOString();
    expect(
      (await w.post("/api/v1/sessions", { tableId: m.t2.id, startedAt: future })).body.error.code,
    ).toBe("START_IN_FUTURE");
  });
});

describe("pause, resume, move", () => {
  it("paused time is never billed", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id);
    ctx.clock.advanceMinutes(30);
    expect((await w.post(`/api/v1/sessions/${s.id}/pause`)).body.session.status).toBe("paused");
    expect((await w.post(`/api/v1/sessions/${s.id}/pause`)).body.error.code).toBe("NOT_RUNNING");
    ctx.clock.advanceMinutes(20);
    expect((await w.post(`/api/v1/sessions/${s.id}/resume`)).body.session.status).toBe("open");
    ctx.clock.advanceMinutes(40);
    const est = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.estimate;
    expect(est.time.actualMinutes).toBe(70);
    expect(est.time.billedMinutes).toBe(75);
    expect(est.tableChargePaise).toBe(37_500);
  });

  it("moving tables splits segments and bills both rates", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t3.id); // Medium
    ctx.clock.advanceMinutes(40);
    const moved = await w.post(`/api/v1/sessions/${s.id}/move`, { tableId: m.t1.id }); // Royal
    expect(moved.status).toBe(200);
    expect(moved.body.session.tableName).toBe("Table 1");
    ctx.clock.advanceMinutes(61);
    const detail = (await w.get(`/api/v1/sessions/${s.id}`)).body.session;
    expect(
      detail.segments.map((x: { tableName: string; ratePerHourPaise: number }) => [
        x.tableName,
        x.ratePerHourPaise,
      ]),
    ).toEqual([
      ["Table 3", 20_000],
      ["Table 1", 30_000],
    ]);
    // 101 min → 105: Medium 40 min (₹133.33) + Royal 65 min (₹325), then 67 paise round off
    expect(detail.estimate.lines.map((l: { amountPaise: number }) => l.amountPaise)).toEqual([
      13_333, 32_500, 67,
    ]);
    expect(detail.estimate.totalPaise).toBe(45_900);
    // The old table is free again, the new one is busy.
    expect((await w.post("/api/v1/sessions", { tableId: m.t3.id })).status).toBe(201);
    expect(
      (await w.post(`/api/v1/sessions/${s.id}/move`, { tableId: m.t3.id })).body.error.code,
    ).toBe("TABLE_BUSY");
  });

  it("moving a paused session changes the table without adding time", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id);
    ctx.clock.advanceMinutes(10);
    await w.post(`/api/v1/sessions/${s.id}/pause`);
    ctx.clock.advanceMinutes(5);
    await w.post(`/api/v1/sessions/${s.id}/move`, { tableId: m.t4.id });
    await w.post(`/api/v1/sessions/${s.id}/resume`);
    ctx.clock.advanceMinutes(10);
    const detail = (await w.get(`/api/v1/sessions/${s.id}`)).body.session;
    expect(detail.segments.map((x: { tableName: string }) => x.tableName)).toEqual([
      "Table 1",
      "Table 4",
    ]);
    expect(detail.estimate.time.actualMinutes).toBe(20);
  });
});

describe("stop for now, pay later", () => {
  it("frees the table, keeps the time unpaid, carries on at another table and bills once", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id, { walkInName: "Rohit" }); // Royal ₹300/h
    ctx.clock.advanceMinutes(30);
    const held = await w.post(`/api/v1/sessions/${s.id}/hold`);
    expect(held.status).toBe(200);
    expect(held.body.session.status).toBe("held");
    expect(held.body.session.estimate.time.actualMinutes).toBe(30);

    // The table is free for the next group; the stopped game waits in its own list.
    const board = (await w.get("/api/v1/board")).body;
    expect(board.tables.find((t: { id: string }) => t.id === m.t1.id).session).toBeNull();
    const other = await start(w, m.t1.id);
    const list = (await w.get("/api/v1/sessions?status=held")).body.items;
    expect(list.map((x: { id: string }) => x.id)).toEqual([s.id]);
    expect((await w.post(`/api/v1/sessions/${s.id}/hold`)).body.error.code).toBe("NOT_ON_TABLE");
    expect(
      (await w.post(`/api/v1/sessions/${s.id}/move`, { tableId: m.t3.id })).body.error.code,
    ).toBe("SESSION_HELD");

    // 45 minutes later they play again, on whichever table is free. The gap is never billed.
    ctx.clock.advanceMinutes(45);
    expect(
      (await w.post(`/api/v1/sessions/${s.id}/resume`, { tableId: m.t1.id })).body.error.code,
    ).toBe("TABLE_BUSY");
    const again = await w.post(`/api/v1/sessions/${s.id}/resume`, { tableId: m.t3.id });
    expect(again.status).toBe(200);
    expect(again.body.session).toMatchObject({ status: "open", tableName: "Table 3" });
    expect((await w.get("/api/v1/sessions?status=held")).body.items).toEqual([]);
    ctx.clock.advanceMinutes(30);

    const preview = (await w.get(`/api/v1/sessions/${s.id}`)).body.session;
    expect(
      preview.segments.map((x: { tableName: string; ratePerHourPaise: number }) => [
        x.tableName,
        x.ratePerHourPaise,
      ]),
    ).toEqual([
      ["Table 1", 30_000],
      ["Table 3", 20_000],
    ]);
    expect(preview.estimate.time.actualMinutes).toBe(60);
    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: preview.version,
      payments: [{ method: "cash", amountPaise: preview.estimate.totalPaise }],
    });
    expect(close.status).toBe(201);
    // Royal 30 min (₹150) + Medium 30 min (₹100), one bill.
    expect(close.body.bill.totalPaise).toBe(25_000);
    expect((await w.get(`/api/v1/sessions/${other.id}`)).body.session.status).toBe("open");
  });

  it("a stopped game can be paid without playing again, and carries on at its own table by default", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t2.id);
    ctx.clock.advanceMinutes(60);
    await w.post(`/api/v1/sessions/${s.id}/pause`);
    expect((await w.post(`/api/v1/sessions/${s.id}/hold`)).body.session.status).toBe("held");
    ctx.clock.advanceMinutes(10);
    const back = await w.post(`/api/v1/sessions/${s.id}/resume`);
    expect(back.body.session).toMatchObject({ status: "open", tableName: "Table 2" });
    ctx.clock.advanceMinutes(5);
    const held = (await w.post(`/api/v1/sessions/${s.id}/hold`)).body.session;
    ctx.clock.advanceMinutes(120);
    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: held.version,
      payments: [{ method: "cash", amountPaise: held.estimate.totalPaise }],
    });
    expect(close.status).toBe(201);
    expect(close.body.bill.totalPaise).toBe(held.estimate.totalPaise);
  });
});

describe("closing with an earlier end time", () => {
  it("bills only up to when play really ended, with a reason, and audits the change", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id, { walkInName: "Rohit" }); // Royal ₹300/h
    const startedAt = ctx.clock.now().getTime();
    ctx.clock.advanceMinutes(60); // they finish here…
    ctx.clock.advanceMinutes(90); // …but the internet is down until now
    const end = new Date(startedAt + 60 * 60_000).toISOString();

    const pv = (
      await w.get(`/api/v1/sessions/${s.id}/bill-preview?endedAt=${encodeURIComponent(end)}`)
    ).body;
    expect(pv.preview.time.actualMinutes).toBe(60);
    expect(pv.preview.totalPaise).toBe(30_000);

    const body = (extra: object) => ({
      version: pv.version,
      payments: [{ method: "cash", amountPaise: 30_000 }],
      endedAt: end,
      ...extra,
    });
    const noReason = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), body({}));
    expect(noReason.body.error.code).toBe("REASON_REQUIRED");
    const future = new Date(ctx.clock.now().getTime() + 10 * 60_000).toISOString();
    expect(
      (
        await w.postIdem(
          `/api/v1/sessions/${s.id}/close`,
          newKey(),
          body({ endedAt: future, endReason: "net down" }),
        )
      ).body.error.code,
    ).toBe("END_IN_FUTURE");
    const beforeStart = new Date(startedAt - 60_000).toISOString();
    expect(
      (
        await w.postIdem(
          `/api/v1/sessions/${s.id}/close`,
          newKey(),
          body({ endedAt: beforeStart, endReason: "net down" }),
        )
      ).body.error.code,
    ).toBe("END_BEFORE_START");

    const ok = await w.postIdem(
      `/api/v1/sessions/${s.id}/close`,
      newKey(),
      body({ endReason: "Internet was down" }),
    );
    expect(ok.status).toBe(201);
    expect(ok.body.bill.totalPaise).toBe(30_000);
    const after = (await w.get(`/api/v1/sessions/${s.id}`)).body.session;
    expect(after.endedAt).toBe(end);
    expect(after.segments[0].endedAt).toBe(end);
    const [audit] = (
      await ctx.db.execute<{ after: { endTimeChanged: { to: string } }; reason: string }>(
        sql`select after, reason from audit_logs where entity_id = ${s.id} and action = 'session.close'`,
      )
    ).rows;
    expect(audit!.after.endTimeChanged.to).toBe(end);
    expect(audit!.reason).toContain("Internet was down");
  });

  it("a paused game's end can only move earlier than the pause", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t3.id);
    const startedAt = ctx.clock.now().getTime();
    ctx.clock.advanceMinutes(40);
    const paused = (await w.post(`/api/v1/sessions/${s.id}/pause`)).body.session;
    ctx.clock.advanceMinutes(30);
    const later = new Date(startedAt + 50 * 60_000).toISOString();
    const res = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: paused.version,
      payments: [{ method: "cash", amountPaise: 100 }],
      endedAt: later,
      endReason: "forgot",
    });
    expect(res.body.error.code).toBe("END_AFTER_STOP");
    const earlier = new Date(startedAt + 30 * 60_000).toISOString();
    const pv = (
      await w.get(`/api/v1/sessions/${s.id}/bill-preview?endedAt=${encodeURIComponent(earlier)}`)
    ).body;
    expect(pv.preview.time.actualMinutes).toBe(30);
  });
});

describe("start-time edit", () => {
  it("needs a reason and the current version, and is audited with old and new values", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const s = await start(w, m.t1.id);
    ctx.clock.advanceMinutes(5);
    const newStart = new Date(ctx.clock.now().getTime() - 45 * 60_000).toISOString();

    expect(
      (await w.patch(`/api/v1/sessions/${s.id}/start-time`, { startedAt: newStart, version: 1 }))
        .status,
    ).toBe(400);
    const stale = await w.patch(`/api/v1/sessions/${s.id}/start-time`, {
      startedAt: newStart,
      version: 99,
      reason: "Forgot to start",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("VERSION_MISMATCH");

    const ok = await w.patch(`/api/v1/sessions/${s.id}/start-time`, {
      startedAt: newStart,
      version: 1,
      reason: "Forgot to start",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.session.version).toBe(2);
    expect(ok.body.session.estimate.time.actualMinutes).toBe(45);

    const future = new Date(ctx.clock.now().getTime() + 60_000).toISOString();
    expect(
      (
        await w.patch(`/api/v1/sessions/${s.id}/start-time`, {
          startedAt: future,
          version: 2,
          reason: "typo",
        })
      ).body.error.code,
    ).toBe("START_IN_FUTURE");

    const audit = (await a.get(`/api/v1/audit-logs?entityType=session&entityId=${s.id}`)).body
      .items;
    expect(audit[0]).toMatchObject({
      action: "session.start_time_edit",
      reason: "Forgot to start",
      userName: "ravi",
    });
    expect(audit[0].after.startedAt).toBe(newStart);
  });

  it("cannot move the start past the end of the first stretch", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t1.id);
    ctx.clock.advanceMinutes(10);
    await w.post(`/api/v1/sessions/${s.id}/pause`);
    ctx.clock.advanceMinutes(10);
    const res = await w.patch(`/api/v1/sessions/${s.id}/start-time`, {
      startedAt: new Date(ctx.clock.now().getTime() - 5 * 60_000).toISOString(),
      version: 2,
      reason: "test it",
    });
    expect(res.body.error.code).toBe("START_AFTER_SEGMENT_END");
  });
});

describe("items", () => {
  it("adds items at the server price, removes them with an audit entry, hides cost from workers", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const s = await start(w, m.t1.id);
    const add = await w.post(`/api/v1/sessions/${s.id}/items`, {
      productId: m.water.id,
      quantity: 2,
      unitPricePaise: 1,
    });
    expect(add.status).toBe(201);
    const item = add.body.session.items[0];
    expect(item).toMatchObject({
      productName: "Water",
      quantity: 2,
      unitPricePaise: 2_000,
      amountPaise: 4_000,
      addedByName: "ravi",
    });
    expect(item).not.toHaveProperty("unitCostPaise");
    for (const l of add.body.session.estimate.lines) expect(l.unitCostPaise).toBeNull();
    expect((await a.get(`/api/v1/sessions/${s.id}`)).body.session.items[0].unitCostPaise).toBe(
      1_200,
    );

    const del = await w.delete(`/api/v1/sessions/${s.id}/items/${item.id}`);
    expect(del.status).toBe(200);
    expect(del.body.session.items).toHaveLength(0);
    const audit = (await a.get(`/api/v1/audit-logs?entityType=session&entityId=${s.id}`)).body
      .items;
    expect(audit[0]).toMatchObject({
      action: "session.item_remove",
      before: { productName: "Water", quantity: 2 },
    });
    expect((await w.delete(`/api/v1/sessions/${s.id}/items/${item.id}`)).status).toBe(404);
  });

  it("parallel adds from two workers all land", async () => {
    await createUser(ctx, { username: "sam" });
    const w1 = await loginAs(ctx.app, "ravi");
    const w2 = await loginAs(ctx.app, "sam");
    const s = await start(w1, m.t1.id);
    const adds = Array.from({ length: 10 }, (_, i) =>
      (i % 2 ? w1 : w2).post(`/api/v1/sessions/${s.id}/items`, {
        productId: m.cola.id,
        quantity: 1,
      }),
    );
    for (const r of await Promise.all(adds)) expect(r.status).toBe(201);
    const detail = (await w1.get(`/api/v1/sessions/${s.id}`)).body.session;
    expect(detail.items).toHaveLength(10);
    expect(detail.version).toBe(11);
    expect(detail.estimate.itemsTotalPaise).toBe(40_000);
  });

  it("rejects inactive products", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    await a.patch(`/api/v1/products/${m.cola.id}`, { isActive: false });
    const s = await start(w, m.t1.id);
    expect(
      (await w.post(`/api/v1/sessions/${s.id}/items`, { productId: m.cola.id, quantity: 1 })).body
        .error.code,
    ).toBe("UNKNOWN_PRODUCT");
  });
});

describe("void", () => {
  it("admin voids with a reason; the table frees up and no bill is created", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const s = await start(w, m.t1.id);
    expect((await a.post(`/api/v1/sessions/${s.id}/void`, {})).status).toBe(400);
    const res = await a.post(`/api/v1/sessions/${s.id}/void`, { reason: "Started on wrong table" });
    expect(res.body.session).toMatchObject({
      status: "void",
      voidReason: "Started on wrong table",
    });
    expect(
      (await w.post(`/api/v1/sessions/${s.id}/items`, { productId: m.water.id, quantity: 1 })).body
        .error.code,
    ).toBe("SESSION_VOID");
    expect((await w.post("/api/v1/sessions", { tableId: m.t1.id })).status).toBe(201);
    expect((await a.get("/api/v1/bills")).body.items).toHaveLength(0);
  });
});

describe("board", () => {
  it("shows every active table, live sessions with running charge, and server time", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const s = await start(w, m.t2.id, { walkInName: "Kiran" });
    await w.post(`/api/v1/sessions/${s.id}/items`, { productId: m.water.id, quantity: 3 });
    ctx.clock.advanceMinutes(61);
    const board = (await w.get("/api/v1/board")).body;
    expect(board.serverNow).toBe(ctx.clock.now().toISOString());
    expect(board.tables.map((t: { name: string }) => t.name)).toEqual([
      "Table 1",
      "Table 2",
      "Table 3",
      "Table 4",
    ]);
    expect(board.tables[0].session).toBeNull();
    expect(board.tables[0]).toMatchObject({ ratePerHourPaise: 30_000, tableTypeName: "Royal" });
    expect(board.tables[1].session).toMatchObject({
      customerName: "Kiran",
      status: "open",
      itemCount: 3,
      itemsTotalPaise: 6_000,
      billedMinutes: 75,
      tableChargePaise: 37_500,
      totalPaise: 43_500,
    });
    expect(board.tables[1].session.segments).toHaveLength(1);
  });
});

describe("changing who pays", () => {
  it("switches the customer before close; the bill, credit and audit follow the new payer", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const mk = async (name: string) =>
      (await w.post("/api/v1/customers", { name, ignoreDuplicates: true })).body.customer as {
        id: string;
      };
    const winner = await mk("Winner Wasim");
    const loser = await mk("Loser Lalit");
    const s = await start(w, m.t1.id, { customerId: winner.id });
    ctx.clock.advanceMinutes(60);

    // Stale screens are refused; both a customer and a walk-in name at once is invalid.
    const stale = await w.patch(`/api/v1/sessions/${s.id}/customer`, {
      customerId: loser.id,
      version: 99,
    });
    expect(stale.body.error.code).toBe("VERSION_MISMATCH");
    expect(
      (
        await w.patch(`/api/v1/sessions/${s.id}/customer`, {
          customerId: loser.id,
          walkInName: "x",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await w.patch(`/api/v1/sessions/${s.id}/customer`, {
          customerId: "00000000-0000-4000-8000-000000000000",
        })
      ).body.error.code,
    ).toBe("UNKNOWN_CUSTOMER");

    // To a walk-in name and then to the loser.
    const walk = await w.patch(`/api/v1/sessions/${s.id}/customer`, {
      walkInName: "Guest",
      version: 1,
    });
    expect(walk.status).toBe(200);
    expect(walk.body.session).toMatchObject({
      customer: null,
      customerName: "Guest",
      version: 2,
    });
    const ok = await w.patch(`/api/v1/sessions/${s.id}/customer`, {
      customerId: loser.id,
      version: 2,
    });
    expect(ok.body.session).toMatchObject({
      customer: expect.objectContaining({ id: loser.id }),
      customerName: "Loser Lalit",
    });

    const preview = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body;
    expect(preview.credit.customerId).toBe(loser.id);
    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: preview.version,
      payments: [{ method: "credit", amountPaise: 30_000 }],
    });
    expect(close.status).toBe(201);
    expect(close.body.bill.customerName).toBe("Loser Lalit");
    const dueOf = async (id: string) =>
      (await w.get(`/api/v1/customers/${id}`)).body.customer.duePaise as number;
    expect(await dueOf(loser.id)).toBe(30_000);
    expect(await dueOf(winner.id)).toBe(0);

    // Closed sessions cannot change hands.
    const late = await w.patch(`/api/v1/sessions/${s.id}/customer`, { customerId: winner.id });
    expect(late.body.error.code).toBe("SESSION_ALREADY_CLOSED");

    const audit = (await a.get(`/api/v1/audit-logs?entityType=session&entityId=${s.id}`)).body
      .items;
    const changes = audit.filter((e: { action: string }) => e.action === "session.customer_change");
    expect(changes).toHaveLength(2);
    expect(changes[0].after).toEqual({ customerId: loser.id, walkInName: null });
  });
});
