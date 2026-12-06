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

async function customer(c: Client, name: string, extra: object = {}) {
  const res = await c.post("/api/v1/customers", { name, ignoreDuplicates: true, ...extra });
  expect(res.status).toBe(201);
  return res.body.customer as { id: string; name: string };
}
/** A counter sale of `n` waters (₹20 each) paid with the given payments. */
function waterSale(c: Client, customerId: string | null, n: number, payments: object[]) {
  return c.postIdem("/api/v1/counter-sales", newKey(), {
    items: [{ productId: m.water.id, quantity: n }],
    payments,
    ...(customerId ? { customerId } : { customerName: "Walk-in" }),
  });
}
const due = async (c: Client, id: string) =>
  (await c.get(`/api/v1/customers/${id}`)).body.customer.duePaise as number;

describe("credit as a payment method", () => {
  it("needs a saved customer: walk-in sessions, name-only sales and anonymous tabs are refused", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const sale = await waterSale(w, null, 1, [{ method: "credit", amountPaise: 2_000 }]);
    expect(sale.status).toBe(422);
    expect(sale.body.error.code).toBe("CREDIT_NEEDS_CUSTOMER");

    const s = (await w.post("/api/v1/sessions", { tableId: m.t1.id, walkInName: "Guest" })).body
      .session;
    const close = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: 1,
      payments: [],
    });
    expect(close.status).toBe(201); // ₹0, fine
    const tab = (
      await w.post("/api/v1/counter-tabs", {
        customerName: "No record",
        items: [{ productId: m.water.id, quantity: 1 }],
      })
    ).body.tab;
    const pay = await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
      version: tab.version,
      payments: [{ method: "credit", amountPaise: 2_000 }],
    });
    expect(pay.body.error.code).toBe("CREDIT_NEEDS_CUSTOMER");
    expect(
      Number(
        (
          await ctx.db.execute<{ n: string }>(
            sql`select count(*) as n from bills where status = 'paid' and total_paise > 0`,
          )
        ).rows[0]!.n,
      ),
    ).toBe(0);
  });

  it("a split of cash and credit charges only the credit part, linked to the bill", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w, "Arjun");
    const res = await waterSale(w, c.id, 5, [
      { method: "cash", amountPaise: 4_000 },
      { method: "credit", amountPaise: 6_000 },
    ]);
    expect(res.status).toBe(201);
    expect(await due(w, c.id)).toBe(6_000);
    const ledger = (await w.get(`/api/v1/customers/${c.id}/ledger`)).body;
    expect(ledger.items[0]).toMatchObject({
      entryType: "charge",
      amountPaise: 6_000,
      balanceAfterPaise: 6_000,
      billNumber: res.body.bill.billNumber,
      createdByName: "ravi",
    });
    const today = (await w.get("/api/v1/bills")).body.summary;
    expect(today).toMatchObject({ totalPaise: 10_000, cashPaise: 4_000, creditPaise: 6_000 });
  });

  it("a table session for a saved customer can go fully on credit; the preview says how much room is left", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Kiran");
    await a.patch(`/api/v1/customers/${c.id}`, { creditLimitPaise: 50_000 });
    const s = (await w.post("/api/v1/sessions", { tableId: m.t1.id, customerId: c.id })).body
      .session;
    ctx.clock.advanceMinutes(60);
    const preview = (await w.get(`/api/v1/sessions/${s.id}/bill-preview`)).body;
    expect(preview.credit).toEqual({
      customerId: c.id,
      customerName: "Kiran",
      duePaise: 0,
      limitPaise: 50_000,
    });
    const res = await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
      version: preview.version,
      payments: [{ method: "credit", amountPaise: 30_000 }],
    });
    expect(res.status).toBe(201);
    expect(await due(w, c.id)).toBe(30_000);
  });

  it("an open tab for a saved customer can be paid on credit", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w, "Bala");
    const tab = (
      await w.post("/api/v1/counter-tabs", {
        customerId: c.id,
        items: [{ productId: m.cola.id, quantity: 2 }],
      })
    ).body.tab;
    const res = await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
      version: tab.version,
      payments: [{ method: "credit", amountPaise: 8_000 }],
    });
    expect(res.status).toBe(201);
    expect(await due(w, c.id)).toBe(8_000);
  });
});

describe("credit limits", () => {
  it("refuses credit beyond the limit with the reason, accepts up to it exactly; no limit means unlimited", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Arjun");
    expect(
      (await waterSale(w, c.id, 50, [{ method: "credit", amountPaise: 100_000 }])).status,
    ).toBe(201); // unlimited
    await a.patch(`/api/v1/customers/${c.id}`, { creditLimitPaise: 110_000 });

    const over = await waterSale(
      w,
      c.id,
      1,
      [{ method: "credit", amountPaise: 2_000 }].map((p) => ({ ...p, amountPaise: 2_000 })),
    );
    expect(over.status).toBe(201); // 102,000 ≤ 110,000
    const tooMuch = await waterSale(w, c.id, 5, [{ method: "credit", amountPaise: 10_000 }]);
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({
      code: "CREDIT_LIMIT_EXCEEDED",
      details: { duePaise: 102_000, limitPaise: 110_000, availablePaise: 8_000 },
    });
    expect(tooMuch.body.error.message).toContain("₹80 more");
    expect((await waterSale(w, c.id, 4, [{ method: "credit", amountPaise: 8_000 }])).status).toBe(
      201,
    ); // exactly to the limit
    expect(await due(w, c.id)).toBe(110_000);
    // Nothing was half-saved by the refused sale.
    expect(
      Number(
        (await ctx.db.execute<{ n: string }>(sql`select count(*) as n from bills`)).rows[0]!.n,
      ),
    ).toBe(3);
  });

  it("two simultaneous credit bills cannot together exceed the limit", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Arjun");
    await a.patch(`/api/v1/customers/${c.id}`, { creditLimitPaise: 100_000 });

    // Another "bill" holds the customer's row lock and charges ₹600, but has not committed yet.
    const other = await ctx.pool.connect();
    try {
      await other.query("begin");
      await other.query("select id from customers where id = $1 for no key update", [c.id]);
      await other.query(
        "insert into credit_ledger (customer_id, entry_type, delta_paise, business_date) values ($1, 'charge', 60000, current_date)",
        [c.id],
      );
      // Our ₹600 credit sale starts now. With the lock it must wait, then see ₹600 already due.
      const sale = waterSale(w, c.id, 30, [{ method: "credit", amountPaise: 60_000 }]);
      await new Promise((r) => setTimeout(r, 300));
      await other.query("commit");
      const res = await sale;
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: "CREDIT_LIMIT_EXCEEDED",
        details: { duePaise: 60_000 },
      });
    } finally {
      other.release();
    }
    expect(await due(w, c.id)).toBe(60_000);

    // And plain parallel requests still end within the limit.
    const res = await Promise.all(
      Array.from({ length: 6 }, () =>
        waterSale(w, c.id, 10, [{ method: "credit", amountPaise: 20_000 }]),
      ),
    );
    expect(res.filter((r) => r.status === 201)).toHaveLength(2);
    expect(await due(w, c.id)).toBe(100_000);
  });

  it("an inactive customer cannot take credit or start a table", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Gone");
    await a.patch(`/api/v1/customers/${c.id}`, { isActive: false });
    expect(
      (await waterSale(w, c.id, 1, [{ method: "credit", amountPaise: 2_000 }])).body.error.code,
    ).toBe("UNKNOWN_CUSTOMER");
    expect(
      (await w.post("/api/v1/sessions", { tableId: m.t1.id, customerId: c.id })).body.error.code,
    ).toBe("UNKNOWN_CUSTOMER");
  });
});

describe("settlements", () => {
  it("reduce the due, record method and who; overpayment and nothing-due are refused; a replay records once", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w, "Arjun");
    await waterSale(w, c.id, 10, [{ method: "credit", amountPaise: 20_000 }]);

    const key = newKey();
    const body = { amountPaise: 7_500, method: "upi", reference: "UTR123" };
    const first = await w.postIdem(`/api/v1/customers/${c.id}/settlements`, key, body);
    expect(first.status).toBe(201);
    expect(first.body.duePaise).toBe(12_500);
    expect(
      (await w.postIdem(`/api/v1/customers/${c.id}/settlements`, key, body)).headers[
        "idempotent-replayed"
      ],
    ).toBe("true");
    expect(await due(w, c.id)).toBe(12_500);

    const over = await w.postIdem(`/api/v1/customers/${c.id}/settlements`, newKey(), {
      amountPaise: 12_501,
      method: "cash",
    });
    expect(over.body.error).toMatchObject({ code: "OVERPAYMENT", details: { duePaise: 12_500 } });
    expect(
      (
        await w.postIdem(`/api/v1/customers/${c.id}/settlements`, newKey(), {
          amountPaise: 1,
          method: "card",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await w.postIdem(`/api/v1/customers/${c.id}/settlements`, newKey(), {
          amountPaise: 12_500,
          method: "cash",
        })
      ).body.duePaise,
    ).toBe(0);
    expect(
      (
        await w.postIdem(`/api/v1/customers/${c.id}/settlements`, newKey(), {
          amountPaise: 1,
          method: "cash",
        })
      ).body.error.code,
    ).toBe("NOTHING_DUE");

    const ledger = (await w.get(`/api/v1/customers/${c.id}/ledger`)).body.items;
    expect(
      ledger.map(
        (e: {
          entryType: string;
          amountPaise: number;
          balanceAfterPaise: number;
          method: string | null;
        }) => [e.entryType, e.amountPaise, e.balanceAfterPaise, e.method],
      ),
    ).toEqual([
      ["payment", 12_500, 0, "cash"],
      ["payment", 7_500, 12_500, "upi"],
      ["charge", 20_000, 20_000, null],
    ]);
    expect(ledger[1]).toMatchObject({ reference: "UTR123", createdByName: "ravi" });
    expect(ledger[1].businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("reopen", () => {
  it("reversing a credit bill cancels the charge, and closing again charges again", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Arjun");
    const s = (await w.post("/api/v1/sessions", { tableId: m.t1.id, customerId: c.id })).body
      .session;
    ctx.clock.advanceMinutes(60);
    const bill = (
      await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
        version: 1,
        payments: [
          { method: "cash", amountPaise: 10_000 },
          { method: "credit", amountPaise: 20_000 },
        ],
      })
    ).body.bill;
    expect(await due(w, c.id)).toBe(20_000);

    await a.post(`/api/v1/bills/${bill.id}/reopen`, { reason: "Wrong split" });
    expect(await due(w, c.id)).toBe(0);
    const v = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.version;
    expect(
      (
        await w.postIdem(`/api/v1/sessions/${s.id}/close`, newKey(), {
          version: v,
          payments: [{ method: "credit", amountPaise: 30_000 }],
        })
      ).status,
    ).toBe(201);
    expect(await due(w, c.id)).toBe(30_000);
    const types = (await w.get(`/api/v1/customers/${c.id}/ledger`)).body.items.map(
      (e: { entryType: string; deltaPaise: number }) => [e.entryType, e.deltaPaise],
    );
    expect(types).toEqual([
      ["charge", 30_000],
      ["reversal", -20_000],
      ["charge", 20_000],
    ]);
  });
});

describe("admin tools", () => {
  it("adjustments (signed) and write-offs move the due, need reasons, cannot go below zero, and are audited", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const c = await customer(w, "Arjun");
    await waterSale(w, c.id, 5, [{ method: "credit", amountPaise: 10_000 }]);
    expect(
      (
        await a.post(`/api/v1/customers/${c.id}/adjustments`, {
          deltaPaise: 2_500,
          reason: "Missed a drink last week",
        })
      ).body.duePaise,
    ).toBe(12_500);
    expect(
      (
        await a.post(`/api/v1/customers/${c.id}/adjustments`, {
          deltaPaise: -20_000,
          reason: "Too much",
        })
      ).body.error.code,
    ).toBe("BELOW_ZERO");
    expect(
      (await a.post(`/api/v1/customers/${c.id}/adjustments`, { deltaPaise: -500 })).status,
    ).toBe(400);
    expect(
      (
        await a.post(`/api/v1/customers/${c.id}/writeoffs`, {
          amountPaise: 99_999,
          reason: "Left town",
        })
      ).body.error.code,
    ).toBe("OVER_WRITEOFF");
    expect(
      (
        await a.post(`/api/v1/customers/${c.id}/writeoffs`, {
          amountPaise: 2_500,
          reason: "Goodwill",
        })
      ).body.duePaise,
    ).toBe(10_000);
    const audit = (
      await a.get(`/api/v1/audit-logs?entityType=customer&entityId=${c.id}`)
    ).body.items.map((i: { action: string; reason: string | null }) => [i.action, i.reason]);
    expect(audit.slice(0, 2)).toEqual([
      ["credit.writeoff", "Goodwill"],
      ["credit.adjustment", "Missed a drink last week"],
    ]);
  });

  it("workers can view, settle and edit contact details, but not limits, active flag, adjustments, write-offs or imports", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w, "Arjun");
    expect(
      (await w.patch(`/api/v1/customers/${c.id}`, { notes: "Plays Sundays", phone: "9876500000" }))
        .body.customer,
    ).toMatchObject({ notes: "Plays Sundays", phone: "9876500000" });
    const calls = [
      w.patch(`/api/v1/customers/${c.id}`, { creditLimitPaise: 1 }),
      w.patch(`/api/v1/customers/${c.id}`, { isActive: false }),
      w.post(`/api/v1/customers/${c.id}/adjustments`, { deltaPaise: 100, reason: "test it" }),
      w.post(`/api/v1/customers/${c.id}/writeoffs`, { amountPaise: 100, reason: "test it" }),
      w.post("/api/v1/customers/import-opening", { csv: "a,,1", dryRun: true }),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(403);
    expect((await w.get(`/api/v1/customers/${c.id}`)).body.customer).toMatchObject({
      creditLimitPaise: null,
      duePaise: 0,
    });
  });
});

describe("customers", () => {
  it("warns about similar names and refuses a phone that is already used", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const first = await customer(w, "Ramesh Kumar", { phone: "9876543210" });
    const similar = await w.post("/api/v1/customers", { name: "ramesh kumaar" });
    expect(similar.status).toBe(409);
    expect(similar.body.error).toMatchObject({
      code: "POSSIBLE_DUPLICATE",
      details: { matches: [{ id: first.id, name: "Ramesh Kumar" }] },
    });
    expect(
      (await w.post("/api/v1/customers", { name: "ramesh kumaar", ignoreDuplicates: true })).status,
    ).toBe(201);
    const phone = await w.post("/api/v1/customers", {
      name: "Someone Else",
      phone: "+91 98765 43210",
      ignoreDuplicates: true,
    });
    expect(phone.body.error).toMatchObject({
      code: "PHONE_TAKEN",
      message: "This phone number belongs to Ramesh Kumar",
    });
  });

  it("lists by amount due, filters to those who owe, hides inactive from search, and summarises", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const small = await customer(w, "Small");
    const big = await customer(w, "Big");
    await customer(w, "Nothing");
    const gone = await customer(w, "Gone Away");
    await waterSale(w, small.id, 1, [{ method: "credit", amountPaise: 2_000 }]);
    await waterSale(w, big.id, 10, [{ method: "credit", amountPaise: 20_000 }]);
    await waterSale(w, gone.id, 2, [{ method: "credit", amountPaise: 4_000 }]);
    await a.patch(`/api/v1/customers/${gone.id}`, { isActive: false });

    const all = (await w.get("/api/v1/customers")).body.items.map(
      (c: { name: string; duePaise: number }) => [c.name, c.duePaise],
    );
    expect(all).toEqual([
      ["Big", 20_000],
      ["Small", 2_000],
      ["Nothing", 0],
    ]);
    expect((await w.get("/api/v1/customers?hasDues=1")).body.items).toHaveLength(2);
    expect((await a.get("/api/v1/customers?includeInactive=1&hasDues=1")).body.items).toHaveLength(
      3,
    );
    expect((await w.get("/api/v1/customers/search?q=gone")).body.items).toHaveLength(0);

    const summary = (await w.get("/api/v1/credit/summary")).body;
    expect(summary).toMatchObject({ totalDuePaise: 26_000, customersWithDues: 3 });
    expect(summary.topDebtors.map((d: { name: string }) => d.name)).toEqual([
      "Big",
      "Gone Away",
      "Small",
    ]);
  });
});

describe("opening balance import", () => {
  const csv = [
    "Name,Phone,Amount",
    'Arjun Mehta,98765 43210,"1,250.50"',
    "Bala,,300",
    "Bala,,200",
    "No Amount,,abc",
    ",9000000000,10",
    "Bad Phone,12345,10",
  ].join("\n");

  it("a dry run reports problems and writes nothing; a real run with problems is refused", async () => {
    const a = await loginAs(ctx.app, "boss");
    const dry = (await a.post("/api/v1/customers/import-opening", { csv, dryRun: true })).body;
    expect(dry).toMatchObject({ dryRun: true, problems: 4, totalPaise: 155_050, imported: 0 });
    expect(
      dry.rows.map((r: { line: number; action: string | null; problem: string | null }) => [
        r.line,
        r.action,
        r.problem ? "problem" : null,
      ]),
    ).toEqual([
      [2, "create", null],
      [3, "create", null],
      [4, null, "problem"],
      [5, null, "problem"],
      [6, null, "problem"],
      [7, null, "problem"],
    ]);
    expect((await a.get("/api/v1/customers")).body.items).toHaveLength(0);
    const real = await a.post("/api/v1/customers/import-opening", { csv, dryRun: false });
    expect(real.body.error.code).toBe("IMPORT_HAS_PROBLEMS");
  });

  it("imports clean rows: creates new customers, matches existing ones by phone, and cannot run twice", async () => {
    const a = await loginAs(ctx.app, "boss");
    const existing = await customer(a, "Arjun M", { phone: "9876543210" });
    const clean = "name,phone,amount\nArjun Mehta,9876543210,1250.50\nBala,,300\n";
    const res = (await a.post("/api/v1/customers/import-opening", { csv: clean, dryRun: false }))
      .body;
    expect(res).toMatchObject({ dryRun: false, imported: 2, totalPaise: 155_050 });
    expect(res.rows.map((r: { action: string }) => r.action)).toEqual(["match", "create"]);
    expect(await due(a, existing.id)).toBe(125_050);
    const list = (await a.get("/api/v1/customers")).body.items.map(
      (c: { name: string; duePaise: number }) => [c.name, c.duePaise],
    );
    expect(list).toEqual([
      ["Arjun M", 125_050],
      ["Bala", 30_000],
    ]);
    const again = (await a.post("/api/v1/customers/import-opening", { csv: clean, dryRun: true }))
      .body;
    expect(again.problems).toBe(2);
    expect(again.rows[0].problem).toContain("already has an opening balance");
  });
});

describe("ledger rules", () => {
  it("the database enforces the sign of every entry type", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const c = await customer(w, "Arjun");
    const bad = [
      ["opening", -1],
      ["charge", -1],
      ["payment", 1],
      ["writeoff", 1],
      ["reversal", 1],
      ["adjustment", 0],
    ] as const;
    for (const [t, d] of bad) {
      await expect(
        ctx.db.execute(
          sql`insert into credit_ledger (customer_id, entry_type, delta_paise, business_date) values (${c.id}, ${t}, ${d}, '2026-01-01')`,
        ),
      ).rejects.toThrow();
    }
  });

  it("after random operations, the due equals the manual sum of the ledger and the expected model", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const people = [await customer(w, "P1"), await customer(w, "P2")];
    const expected = new Map(people.map((p) => [p.id, 0]));
    const bills: { id: string; customerId: string; credit: number }[] = [];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let i = 0; i < 40; i++) {
      const p = people[rand(2)]!;
      const cur = expected.get(p.id)!;
      const op = rand(5);
      if (op <= 1) {
        const n = 1 + rand(5);
        const credit = rand(2) ? n * 2_000 : 2_000;
        const pays =
          credit === n * 2_000
            ? [{ method: "credit", amountPaise: credit }]
            : [
                { method: "cash", amountPaise: n * 2_000 - credit },
                { method: "credit", amountPaise: credit },
              ];
        const r = await waterSale(
          w,
          p.id,
          n,
          pays.filter((x) => x.amountPaise > 0),
        );
        expect(r.status).toBe(201);
        bills.push({ id: r.body.bill.id, customerId: p.id, credit });
        expected.set(p.id, cur + credit);
      } else if (op === 2 && cur > 0) {
        const amt = 1 + rand(cur);
        await w.postIdem(`/api/v1/customers/${p.id}/settlements`, newKey(), {
          amountPaise: amt,
          method: rand(2) ? "cash" : "upi",
        });
        expected.set(p.id, cur - amt);
      } else if (op === 3 && bills.length) {
        const [b] = bills.splice(rand(bills.length), 1);
        await a.post(`/api/v1/bills/${b!.id}/reopen`, { reason: "random check" });
        expected.set(b!.customerId, expected.get(b!.customerId)! - b!.credit);
      } else if (op === 4) {
        await a.post(`/api/v1/customers/${p.id}/adjustments`, {
          deltaPaise: 500,
          reason: "random check",
        });
        expected.set(p.id, cur + 500);
      }
    }
    for (const p of people) {
      const sum = await ctx.db.execute<{ s: number }>(
        sql`select coalesce(sum(delta_paise), 0)::int as s from credit_ledger where customer_id = ${p.id}`,
      );
      expect(await due(w, p.id)).toBe(Number(sum.rows[0]!.s));
      expect(await due(w, p.id)).toBe(expected.get(p.id));
    }
  });
});
