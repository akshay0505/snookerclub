import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { createLogger } from "../../src/lib/logger.js";
import {
  createUser,
  loginAs,
  newKey,
  resetDb,
  seedMasters,
  setupTestApp,
  type TestCtx,
} from "../helpers.js";

/**
 * Dashboard figures need exact dates, so this file runs on its own clock that each test sets.
 * Wednesday 11 Feb 2026, 10:00 in Kolkata (business day cut-off 6 am).
 */
const START = "2026-02-11T04:30:00.000Z";
const clock = {
  t: Date.parse(START),
  now: () => new Date(clock.t),
  set: (iso: string) => void (clock.t = Date.parse(iso)),
  advanceMinutes: (m: number) => void (clock.t += m * 60_000),
  advanceDays: (d: number) => void (clock.t += d * 86_400_000),
};
const base = setupTestApp();
const app = buildApp({
  config: base.config,
  db: base.db,
  logger: createLogger("silent"),
  now: clock.now,
});
const ctx = { ...base, app, clock } as unknown as TestCtx;
afterAll(() => base.pool.end());

type Client = Awaited<ReturnType<typeof loginAs>>;
let m: Awaited<ReturnType<typeof seedMasters>>;
let a: Client;
let w: Client;

beforeEach(async () => {
  clock.set(START);
  await resetDb(ctx);
  m = await seedMasters(ctx);
  await createUser(ctx, { username: "boss", role: "admin" });
  await createUser(ctx, { username: "ravi" });
  a = await loginAs(app, "boss");
  w = await loginAs(app, "ravi");
});

async function start(tableId: string, who: { customerId?: string } = {}) {
  const res = await w.post("/api/v1/sessions", {
    tableId,
    ...(who.customerId ? { customerId: who.customerId } : { walkInName: "Guest" }),
  });
  expect(res.status).toBe(201);
  return res.body.session.id as string;
}
async function close(id: string, method: "cash" | "upi" | "credit" = "cash") {
  const v = (await w.get(`/api/v1/sessions/${id}`)).body.session.version;
  const total = (await w.get(`/api/v1/sessions/${id}/bill-preview`)).body.preview.totalPaise;
  const res = await w.postIdem(`/api/v1/sessions/${id}/close`, newKey(), {
    version: v,
    payments: total ? [{ method, amountPaise: total }] : [],
  });
  expect(res.status).toBe(201);
  return res.body.bill as { id: string; totalPaise: number; businessDate: string };
}
/** A whole game: start now, play `minutes`, close and pay. */
async function play(
  tableId: string,
  minutes: number,
  method: "cash" | "upi" | "credit" = "cash",
  customerId?: string,
) {
  const id = await start(tableId, { customerId });
  clock.advanceMinutes(minutes);
  return close(id, method);
}
async function customer(name: string, limitPaise?: number) {
  const res = await a.post("/api/v1/customers", { name, ignoreDuplicates: true });
  expect(res.status).toBe(201);
  const id = res.body.customer.id as string;
  if (limitPaise !== undefined)
    expect(
      (await a.patch(`/api/v1/customers/${id}`, { creditLimitPaise: limitPaise })).status,
    ).toBe(200);
  return id;
}
function sale(
  customerId: string | null,
  waters: number,
  method: "cash" | "upi" | "credit" = "cash",
) {
  return w.postIdem("/api/v1/counter-sales", newKey(), {
    items: [{ productId: m.water.id, quantity: waters }],
    payments: [{ method, amountPaise: waters * 2_000 }],
    ...(customerId ? { customerId } : { customerName: "Walk-in" }),
  });
}
const today = async () => (await a.get("/api/v1/dashboard/today")).body;
const cards = async () => (await a.get("/api/v1/dashboard/insights")).body.all as string[];

describe("hours run and the Today strip", () => {
  it("adds up played time; paused time and voided tables are left out; a running table counts up to now", async () => {
    await play(m.t1.id, 60); // Royal ₹300
    const t3 = await start(m.t3.id);
    clock.advanceMinutes(30);
    expect((await w.post(`/api/v1/sessions/${t3}/pause`, {})).status).toBe(200);
    clock.advanceMinutes(30); // paused: not played
    expect((await w.post(`/api/v1/sessions/${t3}/resume`, {})).status).toBe(200);
    const t4 = await start(m.t4.id);
    clock.advanceMinutes(15);
    expect(
      (await a.post(`/api/v1/sessions/${t4}/void`, { reason: "Started by mistake" })).status,
    ).toBe(200);

    const t = await today();
    expect(t.businessDate).toBe("2026-02-11");
    expect(t.hours.seconds).toBe(60 * 60 + 45 * 60);
    expect(t.hours.byTable).toEqual([
      expect.objectContaining({ name: "Table 1", seconds: 3600 }),
      expect.objectContaining({ name: "Table 3", seconds: 2700 }),
    ]);
    expect(t.hours.byType).toEqual([
      expect.objectContaining({ name: "Medium", seconds: 2700 }),
      expect.objectContaining({ name: "Royal", seconds: 3600 }),
    ]);
    expect(t.running).toMatchObject({ count: 1, ofTables: 4 });
    // Medium ₹200/h, 45 minutes so far: ₹150.
    expect(t.running.sessions[0]).toMatchObject({
      tableName: "Table 3",
      playedSeconds: 2700,
      estimatePaise: 15_000,
    });
    expect(t.earned).toMatchObject({
      totalPaise: 30_000,
      tablePaise: 30_000,
      runningEstimatePaise: 15_000,
      bills: 1,
    });
    expect(t.received).toMatchObject({ cashPaise: 30_000, upiPaise: 0 });

    clock.advanceMinutes(5);
    expect((await today()).hours.seconds).toBe(60 * 60 + 50 * 60);
  });

  it("splits a session crossing the cut-off between the two business days, and a moved session under each table", async () => {
    // 05:00 on 12 Feb (still business day 11 Feb) until 07:00 (business day 12 Feb).
    clock.set("2026-02-11T23:30:00.000Z");
    const id = await start(m.t1.id);
    clock.advanceMinutes(30);
    expect((await w.post(`/api/v1/sessions/${id}/move`, { tableId: m.t2.id })).status).toBe(200);
    clock.advanceMinutes(90);
    const bill = await close(id);
    expect(bill.businessDate).toBe("2026-02-12");

    const day11 = (await a.get("/api/v1/dashboard/utilisation?from=2026-02-11&to=2026-02-11")).body;
    const day12 = (await a.get("/api/v1/dashboard/utilisation?from=2026-02-12&to=2026-02-12")).body;
    const secs = (u: { byTable: { name: string; seconds: number }[] }, n: string) =>
      u.byTable.find((t) => t.name === n)!.seconds;
    expect([secs(day11, "Table 1"), secs(day11, "Table 2")]).toEqual([1800, 1800]);
    expect([secs(day12, "Table 1"), secs(day12, "Table 2")]).toEqual([0, 3600]);
    expect(day11.openingHoursNote).toMatch(/24 hours a day/);
    expect(day11.byTable[0].percent).toBe(2.1); // 30 min of 24 h
    expect((await today()).hours.seconds).toBe(3600);
  });

  it("compares with the same weekday of the last 4 weeks at the same time of day", async () => {
    await play(m.t1.id, 60); // Wed 11 Feb 10:00–11:00, ₹300
    clock.advanceMinutes(120);
    await play(m.t1.id, 60); // 13:00–14:00: later in the day than "now" next week
    clock.set("2026-02-18T05:30:00.000Z"); // Wed 18 Feb 11:00
    await play(m.t3.id, 30); // ₹100, 30 min
    const t = await today();
    expect(t.comparison).toMatchObject({
      basedOn: ["2026-02-11"],
      usualSeconds: 3600,
      usualEarnedPaise: 30_000,
      hoursChangePercent: -50,
      earnedChangePercent: -66.7,
    });
  });
});

describe("revenue", () => {
  it("day totals equal the bills; a reopened bill drops out and its corrected bill counts once", async () => {
    const first = await play(m.t1.id, 60); // ₹300
    expect((await sale(null, 2)).status).toBe(201); // ₹40
    expect(
      (await a.post(`/api/v1/bills/${first.id}/reopen`, { reason: "Wrong table" })).status,
    ).toBe(200);
    const reId = (await w.get("/api/v1/sessions?status=reopened")).body.items[0].id;
    await close(reId, "upi");
    clock.advanceDays(1);
    await play(m.t3.id, 30); // 12 Feb ₹100

    const r = (
      await a.get("/api/v1/dashboard/revenue?granularity=day&from=2026-02-11&to=2026-02-12")
    ).body;
    expect(r.points.map((p: { key: string; totalPaise: number }) => [p.key, p.totalPaise])).toEqual(
      [
        ["2026-02-11", 34_000],
        ["2026-02-12", 10_000],
      ],
    );
    expect(r.points[0]).toMatchObject({ tablePaise: 30_000, itemPaise: 4_000, bills: 2 });
    expect(r.totals).toMatchObject({ totalPaise: 44_000, previousTotalPaise: 0 });
    // Moving average over 7 days: (340 + 100) / 7.
    expect(r.points[1].movingAveragePaise).toBe(Math.round(44_000 / 7));

    const mix = (await a.get("/api/v1/dashboard/payment-mix?from=2026-02-11&to=2026-02-12")).body;
    expect(mix.items).toEqual([
      expect.objectContaining({ method: "cash", amountPaise: 14_000 }),
      expect.objectContaining({ method: "upi", amountPaise: 30_000 }),
      expect.objectContaining({ method: "credit", amountPaise: 0 }),
    ]);
  });

  it("months follow business dates: a bill at 2 am on the 1st belongs to the month before", async () => {
    clock.set("2026-02-28T20:30:00.000Z"); // 1 Mar 02:00 Kolkata = business day 28 Feb
    expect((await sale(null, 1)).status).toBe(201);
    clock.set("2026-03-01T04:30:00.000Z"); // 1 Mar 10:00
    expect((await sale(null, 3)).status).toBe(201);
    const r = (await a.get("/api/v1/dashboard/revenue?granularity=month")).body;
    const byKey = Object.fromEntries(
      r.points.map((p: { key: string; totalPaise: number }) => [p.key, p.totalPaise]),
    );
    expect(r.points).toHaveLength(12);
    expect(byKey).toMatchObject({ "2026-02": 2_000, "2026-03": 6_000 });
  });
});

describe("Credit Recovery Centre", () => {
  it("ages dues first in, first out, and the history ends at today's outstanding", async () => {
    const arjun = await customer("Arjun");
    expect((await sale(arjun, 5, "credit")).status).toBe(201); // ₹100 on 11 Feb
    clock.advanceDays(10);
    expect((await sale(arjun, 3, "credit")).status).toBe(201); // ₹60 on 21 Feb
    const settle = await a.postIdem(`/api/v1/customers/${arjun}/settlements`, newKey(), {
      amountPaise: 12_000,
      method: "cash",
    });
    expect(settle.status).toBe(201);
    clock.set("2026-03-05T04:30:00.000Z");

    let o = (await a.get("/api/v1/dashboard/credit/overview")).body;
    // ₹100 (11 Feb) cleared, ₹20 of ₹60 (21 Feb) cleared: ₹40 from 21 Feb, 12 days old.
    expect(o).toMatchObject({
      totalOutstandingPaise: 4_000,
      customersWithDues: 1,
      overduePaise: 0,
    });
    expect(o.buckets.map((b: { amountPaise: number }) => b.amountPaise)).toEqual([0, 4_000, 0, 0]);
    expect(o.month).toMatchObject({ givenPaise: 0, collectedPaise: 0 });

    clock.set("2026-03-10T04:30:00.000Z"); // 17 days: overdue
    o = (await a.get("/api/v1/dashboard/credit/overview")).body;
    expect(o).toMatchObject({ overduePaise: 4_000, overdueCustomers: 1 });
    const list = (await a.get("/api/v1/dashboard/credit/customers?filter=overdue")).body.items;
    expect(list[0]).toMatchObject({
      name: "Arjun",
      lastPaymentDate: "2026-02-21",
      lastVisitDate: "2026-02-21",
      ageing: {
        duePaise: 4_000,
        oldestUnpaidDate: "2026-02-21",
        oldestAgeDays: 17,
        overdueDays: 2,
      },
    });

    const h = (
      await a.get("/api/v1/dashboard/credit/history?granularity=day&from=2026-02-10&to=2026-03-10")
    ).body;
    const given = h.points.reduce((s: number, p: { givenPaise: number }) => s + p.givenPaise, 0);
    const collected = h.points.reduce(
      (s: number, p: { collectedPaise: number }) => s + p.collectedPaise,
      0,
    );
    expect([given, collected]).toEqual([16_000, 12_000]);
    expect(h.points.at(-1).outstandingPaise).toBe(4_000);
    expect(h.points.find((p: { key: string }) => p.key === "2026-02-11").outstandingPaise).toBe(
      10_000,
    );

    const months = (await a.get("/api/v1/dashboard/credit/history?granularity=month")).body.points;
    expect(months.at(-1)).toMatchObject({ key: "2026-03", outstandingPaise: 4_000 });
    expect(months.at(-2)).toMatchObject({
      key: "2026-02",
      givenPaise: 16_000,
      collectedPaise: 12_000,
    });

    const one = (await a.get(`/api/v1/dashboard/credit/customers/${arjun}/history`)).body;
    expect(one.points).toEqual([
      { date: "2026-02-11", balancePaise: 10_000 },
      { date: "2026-02-21", balancePaise: 4_000 },
      { date: "2026-03-10", balancePaise: 4_000 },
    ]);
  });

  it("a reopened credit bill cancels its own charge, not the oldest", async () => {
    const c = await customer("Bhavna");
    expect((await sale(c, 5, "credit")).status).toBe(201); // ₹100, 11 Feb
    clock.advanceDays(20);
    const late = (await sale(c, 2, "credit")).body.bill; // ₹40, 3 Mar
    expect(
      (await a.post(`/api/v1/bills/${late.id}/reopen`, { reason: "Wrong customer" })).status,
    ).toBe(200);
    const row = (await a.get("/api/v1/dashboard/credit/customers")).body.items[0];
    expect(row.ageing).toMatchObject({
      duePaise: 10_000,
      oldestUnpaidDate: "2026-02-11",
      overduePaise: 10_000,
    });
  });

  it("opening balances use the `since` date; without one they are marked date unknown", async () => {
    const csv =
      "name,phone,amount,since\nOld Ram,,500,01/01/2026\nNew Shyam,,300,\nBad Date,,10,31/02/2026";
    const dry = (await a.post("/api/v1/customers/import-opening", { csv, dryRun: true })).body;
    expect(
      dry.rows.map((r: { since: string | null; problem: string | null }) => [r.since, r.problem]),
    ).toEqual([
      ["2026-01-01", null],
      [null, null],
      [null, 'Since "31/02/2026" is not a date (use 2026-03-10 or 10/03/2026)'],
    ]);
    const good = csv.split("\n").slice(0, 3).join("\n");
    expect(
      (await a.post("/api/v1/customers/import-opening", { csv: good, dryRun: false })).status,
    ).toBe(200);
    const o = (await a.get("/api/v1/dashboard/credit/overview")).body;
    // Ram: 41 days old (31-60); Shyam: dated today, but marked unknown.
    expect(o.buckets.map((b: { amountPaise: number }) => b.amountPaise)).toEqual([
      30_000, 0, 50_000, 0,
    ]);
    expect(o).toMatchObject({ unknownDatePaise: 30_000, overduePaise: 50_000 });
    const items = (await a.get("/api/v1/dashboard/credit/customers")).body.items;
    expect(
      items.map((i: { name: string; ageing: { hasUnknownDate: boolean } }) => [
        i.name,
        i.ageing.hasUnknownDate,
      ]),
    ).toEqual([
      ["Old Ram", false],
      ["New Shyam", true],
    ]);
    // Never visited and 41 days overdue: at risk.
    expect(items[0].atRisk).toBe(true);
    const future = "name,amount,since\nX,10,2026-12-01";
    expect(
      (await a.post("/api/v1/customers/import-opening", { csv: future, dryRun: true })).body.rows[0]
        .problem,
    ).toBe("Since 2026-12-01 is in the future");
  });

  it("lists write-off candidates: over 180 days owed, no visit for 90", async () => {
    const csv = "name,amount,since\nGone Gopal,800,2025-06-01\nRecent Rita,200,2026-01-20";
    expect((await a.post("/api/v1/customers/import-opening", { csv, dryRun: false })).status).toBe(
      200,
    );
    const r = (await a.get("/api/v1/dashboard/credit/writeoff-candidates")).body.items;
    expect(
      r.map((x: { name: string; olderThan180Paise: number }) => [x.name, x.olderThan180Paise]),
    ).toEqual([["Gone Gopal", 80_000]]);
  });

  it("follow-ups: one open per customer, due ones are counted, and can be marked done", async () => {
    const c = await customer("Chetan");
    expect((await sale(c, 5, "credit")).status).toBe(201);
    const first = await a.post("/api/v1/dashboard/credit/followups", {
      customerId: c,
      note: "Call Monday",
    });
    expect(first.status).toBe(201);
    const second = await a.post("/api/v1/dashboard/credit/followups", {
      customerId: c,
      note: "Will pay Friday",
      promisedOn: "2026-02-13",
    });
    expect(second.status).toBe(201);
    let open = (await a.get("/api/v1/dashboard/credit/followups")).body.items;
    expect(open.map((f: { note: string }) => f.note)).toEqual(["Will pay Friday"]);
    expect((await today()).reminders.followupsDue).toBe(0);
    expect(
      (await a.get("/api/v1/dashboard/credit/customers?filter=no_followup")).body.items,
    ).toEqual([]);

    clock.advanceDays(2);
    expect((await today()).reminders.followupsDue).toBe(1);
    expect((await a.get("/api/v1/dashboard/credit/followups?due=1")).body.items[0].due).toBe(true);
    const id = second.body.followup.id;
    expect(
      (await a.patch(`/api/v1/dashboard/credit/followups/${id}`, { status: "done" })).status,
    ).toBe(200);
    expect(
      (await a.patch(`/api/v1/dashboard/credit/followups/${id}`, { status: "done" })).body.error
        .code,
    ).toBe("FOLLOWUP_DONE");
    open = (await a.get("/api/v1/dashboard/credit/followups")).body.items;
    expect(open).toEqual([]);
  });

  it("shows progress against a credit target", async () => {
    const c = await customer("Dev");
    expect((await sale(c, 10, "credit")).status).toBe(201); // ₹200
    expect((await a.patch("/api/v1/settings", { creditTargetPaise: 15_000 })).status).toBe(200);
    expect((await a.get("/api/v1/dashboard/credit/overview")).body.target).toEqual({
      targetPaise: 15_000,
      met: false,
      abovePaise: 5_000,
    });
  });
});

describe("insight cards", () => {
  it("credit overdue, near limit and at risk fire only when their rule is met", async () => {
    const c = await customer("Esha", 10_000);
    expect((await sale(c, 4, "credit")).status).toBe(201); // ₹80 of ₹100: 80%
    let all = await cards();
    expect(all).not.toContain("credit_overdue");
    expect(all).not.toContain("near_limit");
    expect((await sale(c, 1, "credit")).status).toBe(201); // ₹100: 100%
    expect(await cards()).toContain("near_limit");
    clock.advanceDays(16);
    all = await cards();
    expect(all).toContain("credit_overdue");
    expect(all).not.toContain("at_risk"); // last visit 16 days ago
    clock.advanceDays(14);
    expect(await cards()).toContain("at_risk");
    const res = (await a.get("/api/v1/dashboard/insights")).body.items[0];
    expect(res).toMatchObject({ key: "credit_overdue", window: "older than 15 days" });
    expect(res.text).toBe("₹100 is owed by 1 customer for more than 15 days");
  });

  it("heavy credit today: above twice the usual same-weekday credit by this time", async () => {
    const c = await customer("Farhan");
    expect((await sale(c, 5, "credit")).status).toBe(201); // ₹100 last Wednesday
    clock.advanceDays(7);
    expect((await sale(c, 10, "credit")).status).toBe(201); // ₹200: not above 2×
    expect(await cards()).not.toContain("heavy_credit_today");
    expect((await sale(c, 1, "credit")).status).toBe(201); // ₹220
    expect(await cards()).toContain("heavy_credit_today");
  });

  it("today versus normal: fires when more than 20% off the usual, not when close to it", async () => {
    await play(m.t1.id, 60); // ₹300 by 11:00 last week
    clock.set("2026-02-18T05:30:00.000Z");
    const card = (await a.get("/api/v1/dashboard/insights")).body.items.find(
      (c: { key: string }) => c.key === "today_vs_normal",
    );
    expect(card).toMatchObject({ title: "A slow day", tone: "warning" });
    expect(card.text).toBe(
      "So far today revenue is 100% below normal (₹0 against ₹300), and hours run are 100% below normal",
    );
  });

  it("today versus normal stays quiet on a normal day", async () => {
    await play(m.t1.id, 60);
    clock.set("2026-02-18T04:30:00.000Z");
    await play(m.t1.id, 60);
    expect(await cards()).not.toContain("today_vs_normal");
  });

  it("running out and dead stock", async () => {
    expect(
      (
        await a.post("/api/v1/stock/opening", {
          counts: [
            { productId: m.water.id, quantity: 16 },
            { productId: m.cola.id, quantity: 50 },
          ],
        })
      ).status,
    ).toBe(200);
    expect((await sale(null, 14)).status).toBe(201); // 14 in 14 days: 1 a day, 2 left
    let s = (await a.get("/api/v1/dashboard/stock-outlook")).body.items;
    const water = s.find((x: { name: string }) => x.name === "Water");
    expect(water).toMatchObject({
      stock: 2,
      soldLast14Days: 14,
      perDay: 1,
      daysLeft: 2,
      runningOut: true,
    });
    // Cola has stock but has never sold; it is new, so not dead yet.
    expect(s.find((x: { name: string }) => x.name === "Cola")).toMatchObject({
      runningOut: false,
      daysLeft: null,
    });
    expect(await cards()).toContain("running_out");

    clock.advanceDays(31);
    s = (await a.get("/api/v1/dashboard/stock-outlook")).body.items;
    expect(s.find((x: { name: string }) => x.name === "Water")).toMatchObject({
      dead: true,
      runningOut: false,
    });
    const all = await cards();
    expect(all).toContain("dead_stock");
    expect(all).not.toContain("running_out");
  });

  it("quiet slot: a long idle stretch on a weekday the club played on at least twice", async () => {
    expect(
      (await a.patch("/api/v1/settings", { openingHours: { opening: "10:00", closing: "22:00" } }))
        .status,
    ).toBe(200);
    expect(await cards()).not.toContain("quiet_slot"); // no play yet
    await play(m.t1.id, 60);
    clock.advanceDays(7);
    await play(m.t1.id, 60);
    clock.advanceDays(1);
    const all = (await a.get("/api/v1/dashboard/insights")).body.items;
    const q = all.find((c: { key: string }) => c.key === "quiet_slot");
    expect(q.text).toBe(
      "Wednesday 10 am to 10 pm tables are mostly idle (2% used). A discount could help",
    );
  });

  it("cash differences on two days this week, and not on one", async () => {
    expect((await sale(null, 6)).status).toBe(201); // ₹120 cash
    expect((await a.post("/api/v1/day-closing/2026-02-11", { countedCashPaise: 0 })).status).toBe(
      200,
    );
    clock.advanceDays(1);
    expect(await cards()).not.toContain("cash_difference");
    expect(
      (await a.post("/api/v1/day-closing/2026-02-12", { countedCashPaise: 20_000 })).status,
    ).toBe(200);
    expect(await cards()).toContain("cash_difference");
  });

  it("unusual voids or reopens today", async () => {
    for (let i = 0; i < 3; i++) {
      const id = await start(m.t1.id);
      expect((await a.post(`/api/v1/sessions/${id}/void`, { reason: "Mistake" })).status).toBe(200);
    }
    expect(await cards()).not.toContain("unusual_voids");
    const id = await start(m.t1.id);
    expect((await a.post(`/api/v1/sessions/${id}/void`, { reason: "Mistake" })).status).toBe(200);
    expect(await cards()).toContain("unusual_voids");
  });

  it("membership minutes expiring within 7 days", async () => {
    const c = await customer("Gita");
    const add = (validityDays: number) =>
      a.post(`/api/v1/customers/${c}/membership/adjustments`, {
        deltaMinutes: 60,
        validityDays,
        reason: "Opening minutes",
      });
    expect((await add(30)).status).toBe(201);
    expect(await cards()).not.toContain("minutes_expiring");
    expect((await add(5)).status).toBe(201);
    expect(await cards()).toContain("minutes_expiring");
  });
});

describe("day-end closing", () => {
  it("expected cash = float + cash bills + cash membership + cash settlements − cash out + cash in", async () => {
    const c = await customer("Hari");
    expect((await sale(c, 10, "credit")).status).toBe(201); // ₹200 on credit: not cash
    expect((await sale(null, 5)).status).toBe(201); // ₹100 cash
    expect((await sale(null, 2, "upi")).status).toBe(201); // ₹40 UPI
    await a.postIdem(`/api/v1/customers/${c}/settlements`, newKey(), {
      amountPaise: 5_000,
      method: "cash",
    });
    const plan = (
      await a.post("/api/v1/membership-plans", {
        name: "Silver",
        pricePaise: 50_000,
        minutes: 120,
        tableTypeId: null,
        validityDays: 30,
      })
    ).body.plan;
    expect(
      (
        await a.postIdem(`/api/v1/customers/${c}/recharge`, newKey(), {
          planId: plan.id,
          method: "cash",
        })
      ).status,
    ).toBe(201);
    const entry = (b: object) => a.post("/api/v1/cash-entries", b);
    expect((await entry({ type: "float", amountPaise: 100_000 })).status).toBe(201);
    expect((await entry({ type: "cash_out", amountPaise: 3_000, reason: "Milk" })).status).toBe(
      201,
    );
    expect((await entry({ type: "cash_out", amountPaise: 3_000 })).body.error.code).toBe(
      "REASON_REQUIRED",
    );
    expect(
      (await entry({ type: "cash_in", amountPaise: 1_000, reason: "Change from bank" })).status,
    ).toBe(201);

    const v = (await a.get("/api/v1/day-closing/2026-02-11")).body;
    expect(v.status).toBe("open");
    expect(v.expected.cash).toEqual({
      openingFloatPaise: 100_000,
      cashSalesPaise: 10_000,
      cashMembershipPaise: 50_000,
      cashSettlementsPaise: 5_000,
      cashOutPaise: 3_000,
      cashInPaise: 1_000,
      expectedPaise: 163_000,
    });
    expect(v.expected.upi.expectedPaise).toBe(4_000);
    expect(v.expected.creditSalesPaise).toBe(20_000);

    const closed = (
      await a.post("/api/v1/day-closing/2026-02-11", {
        countedCashPaise: 161_500,
        notes: "Counted twice",
      })
    ).body;
    expect(closed.status).toBe("closed");
    expect(closed.closing).toMatchObject({ differencePaise: -1_500, differenceText: "₹15 short" });
    expect(
      (await a.post("/api/v1/day-closing/2026-02-11", { countedCashPaise: 1 })).body.error.code,
    ).toBe("DAY_ALREADY_CLOSED");
    expect(
      (await entry({ type: "cash_in", amountPaise: 100, reason: "Late" })).body.error.code,
    ).toBe("DAY_CLOSED");

    // The next day reminds about an unclosed day only when that day had activity.
    clock.advanceDays(1);
    expect((await today()).reminders.unclosedDay).toBeNull();
    expect((await sale(null, 1)).status).toBe(201);
    clock.advanceDays(1);
    expect((await today()).reminders.unclosedDay).toBe("2026-02-12");

    // Reopening a bill on a closed day warns, and the closing shows it.
    const bills = (await a.get("/api/v1/bills?date=2026-02-11")).body.items;
    const cashBill = bills.find(
      (b: { totalPaise: number; kind: string }) => b.kind === "counter" && b.totalPaise === 10_000,
    );
    expect((await a.get(`/api/v1/bills/${cashBill.id}`)).body.bill.dayClosed).toBe(true);
    const re = (await a.post(`/api/v1/bills/${cashBill.id}/reopen`, { reason: "Wrong items" }))
      .body;
    expect(re.closedDayWarning).toMatch(/2026-02-11 was already closed/);
    expect((await a.get("/api/v1/day-closing/2026-02-11")).body.reopenedAfterClosing).toHaveLength(
      1,
    );

    expect((await a.post("/api/v1/day-closing/2026-02-11/reopen", { reason: "x" })).status).toBe(
      400,
    );
    const reopened = (
      await a.post("/api/v1/day-closing/2026-02-11/reopen", { reason: "Bill reopened" })
    ).body;
    expect(reopened.status).toBe("reopened");
    const again = (await a.post("/api/v1/day-closing/2026-02-11", { countedCashPaise: 151_500 }))
      .body;
    expect(again.closing).toMatchObject({
      expectedCashPaise: 153_000,
      differenceText: "₹15 short",
    });
    expect((await a.get("/api/v1/day-closings")).body.items).toHaveLength(1);
    expect((await a.get("/api/v1/day-closing/2026-03-01")).body.error.code).toBe("FUTURE_DATE");
  });
});

describe("detail reports", () => {
  it("items, rounding, sessions summary, memberships, discounts and watchlist add up", async () => {
    // Royal 50 min → billed 60 (15-min steps, up): 10 extra minutes = ₹50.
    const id = await start(m.t1.id);
    await w.post(`/api/v1/sessions/${id}/items`, { productId: m.cola.id, quantity: 2 });
    clock.advanceMinutes(50);
    await close(id);
    expect((await sale(null, 3)).status).toBe(201);

    const items = (await a.get("/api/v1/dashboard/items")).body;
    expect(
      items.items.map(
        (i: { name: string; quantity: number; revenuePaise: number; profitPaise: number }) => [
          i.name,
          i.quantity,
          i.revenuePaise,
          i.profitPaise,
        ],
      ),
    ).toEqual([
      ["Cola", 2, 8_000, 2_400],
      ["Water", 3, 6_000, 2_400],
    ]);
    const r = (await a.get("/api/v1/dashboard/rounding")).body;
    expect(r.totals).toEqual({
      playedMinutes: 50,
      billedMinutes: 60,
      extraMinutes: 10,
      extraPaise: 5_000,
    });
    const s = (await a.get("/api/v1/dashboard/sessions-summary")).body;
    expect(s).toMatchObject({ sessions: 1, averageMinutes: 50, averageBillPaise: 38_000 });
    const y = (await a.get("/api/v1/dashboard/yield")).body;
    expect(y.byType.find((t: { name: string }) => t.name === "Royal")).toMatchObject({
      tablePaise: 30_000,
      seconds: 3000,
      perHourPaise: 36_000,
    });
    const peak = (await a.get("/api/v1/dashboard/peak-hours")).body;
    expect(peak.rows[3].hours[10].minutes).toBe(50); // Wednesday 10:00
    const watch = (await a.get("/api/v1/dashboard/watchlist")).body;
    expect(watch.items.map((i: { key: string }) => i.key)).toContain("voids");
    const mem = (await a.get("/api/v1/dashboard/memberships")).body;
    expect(mem).toMatchObject({ minutesHeld: 0, salesByPlan: [] });
    const disc = (await a.get("/api/v1/dashboard/discounts")).body;
    expect(disc).toMatchObject({ given: [], windows: [] });
    const cust = (await a.get("/api/v1/dashboard/customers?days=30")).body;
    expect(cust).toMatchObject({ newCustomers: 0, returningCustomers: 0 });
    const wd = (await a.get("/api/v1/dashboard/revenue/weekday-pattern")).body;
    expect(wd.items).toHaveLength(7);
  });
});

describe("authorization", () => {
  const reads = [
    "/dashboard/today",
    "/dashboard/revenue",
    "/dashboard/revenue/weekday-pattern",
    "/dashboard/payment-mix",
    "/dashboard/credit/overview",
    "/dashboard/credit/customers",
    "/dashboard/credit/history",
    "/dashboard/credit/customers/00000000-0000-0000-0000-000000000000/history",
    "/dashboard/credit/writeoff-candidates",
    "/dashboard/credit/followups",
    "/dashboard/insights",
    "/dashboard/utilisation",
    "/dashboard/peak-hours",
    "/dashboard/yield",
    "/dashboard/sessions-summary",
    "/dashboard/items",
    "/dashboard/stock-outlook",
    "/dashboard/customers",
    "/dashboard/memberships",
    "/dashboard/discounts",
    "/dashboard/rounding",
    "/dashboard/watchlist",
    "/day-closings",
    "/day-closing/2026-02-11",
  ];
  it("workers get 403 from every dashboard, closing and cash endpoint", async () => {
    for (const path of reads)
      expect([path, (await w.get(`/api/v1${path}`)).status]).toEqual([path, 403]);
    const writes: [string, string][] = [
      ["post", "/dashboard/credit/followups"],
      ["patch", "/dashboard/credit/followups/00000000-0000-0000-0000-000000000000"],
      ["post", "/day-closing/2026-02-11"],
      ["post", "/day-closing/2026-02-11/reopen"],
      ["post", "/cash-entries"],
    ];
    for (const [method, path] of writes) {
      const res =
        method === "post"
          ? await w.post(`/api/v1${path}`, {})
          : await w.patch(`/api/v1${path}`, {});
      expect([path, res.status]).toEqual([path, 403]);
    }
  });
  it("admins can read every report", async () => {
    for (const path of reads.filter((p) => !p.includes("0000-0000")))
      expect([path, (await a.get(`/api/v1${path}`)).status]).toEqual([path, 200]);
  });
});
