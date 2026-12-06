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
async function openTab(c: Client, body: object) {
  const res = await c.post("/api/v1/counter-tabs", body);
  expect(res.status).toBe(201);
  return res.body.tab as { id: string; version: number; totalPaise: number };
}
const count = async (table: string) =>
  Number(
    (await ctx.db.execute<{ n: string }>(sql.raw(`select count(*) as n from ${table}`))).rows[0]!.n,
  );

describe("open counter tabs", () => {
  it("several customers can have open tabs at once, each with its own items", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 2 }],
    });
    const b = await openTab(w, { customerName: "Bala" });
    await w.post(`/api/v1/counter-tabs/${b.id}/items`, { productId: m.cola.id, quantity: 1 });
    await w.post(`/api/v1/counter-tabs/${a.id}/items`, { productId: m.cola.id, quantity: 1 });

    const list = (await w.get("/api/v1/counter-tabs")).body.items;
    expect(
      list.map((t: { customerName: string; totalPaise: number }) => [t.customerName, t.totalPaise]),
    ).toEqual([
      ["Bala", 4_000],
      ["Arjun", 8_000],
    ]);
    expect(list[1].items[0]).not.toHaveProperty("unitCostPaise");
    expect(list[1]).toMatchObject({ itemCount: 3, createdByName: "ravi", status: "open" });
  });

  it("needs a customer name, uses the saved customer's name, and prices from the server", async () => {
    const w = await loginAs(ctx.app, "ravi");
    expect((await w.post("/api/v1/counter-tabs", {})).body.error.code).toBe("NAME_REQUIRED");
    const c = (await w.post("/api/v1/customers", { name: "Arjun Mehta" })).body.customer;
    const tab = (
      await w.post("/api/v1/counter-tabs", {
        customerId: c.id,
        items: [{ productId: m.water.id, quantity: 1, unitPricePaise: 1 }],
      })
    ).body.tab;
    expect(tab).toMatchObject({ customerName: "Arjun Mehta", customerId: c.id, totalPaise: 2_000 });
  });

  it("items can be removed (audited); empty tabs can be cancelled by anyone", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    const itemId = (await w.get(`/api/v1/counter-tabs/${tab.id}`)).body.tab.items[0].id;

    expect((await w.post(`/api/v1/counter-tabs/${tab.id}/cancel`, {})).body.error.code).toBe(
      "TAB_HAS_ITEMS",
    );
    expect(
      (await w.delete(`/api/v1/counter-tabs/${tab.id}/items/${itemId}`)).body.tab.items,
    ).toHaveLength(0);
    expect((await w.post(`/api/v1/counter-tabs/${tab.id}/cancel`, {})).body.tab.status).toBe(
      "void",
    );
    expect((await w.get("/api/v1/counter-tabs")).body.items).toHaveLength(0);

    const audit = (
      await a.get(`/api/v1/audit-logs?entityType=counter_tab&entityId=${tab.id}`)
    ).body.items.map((i: { action: string }) => i.action);
    expect(audit).toEqual(["counter_tab.void", "counter_tab.item_remove", "counter_tab.open"]);
  });

  it("an admin can cancel a tab with items, with a reason", async () => {
    const a = await loginAs(ctx.app, "boss");
    const tab = await openTab(a, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    expect((await a.post(`/api/v1/counter-tabs/${tab.id}/cancel`, {})).body.error.code).toBe(
      "REASON_REQUIRED",
    );
    expect(
      (
        await a.post(`/api/v1/counter-tabs/${tab.id}/cancel`, {
          reason: "Customer returned the items",
        })
      ).body.tab,
    ).toMatchObject({ status: "void", voidReason: "Customer returned the items" });
  });
});

describe("paying a tab", () => {
  it("creates one counter bill linked to the tab; a replay returns the same bill", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [
        { productId: m.water.id, quantity: 2 },
        { productId: m.cola.id, quantity: 1 },
      ],
    });
    const key = newKey();
    const body = { version: tab.version, payments: [{ method: "cash", amountPaise: 8_000 }] };
    const res = await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, key, body);
    expect(res.status).toBe(201);
    expect(res.body.bill).toMatchObject({
      kind: "counter",
      customerName: "Arjun",
      totalPaise: 8_000,
      counterOrderId: tab.id,
    });
    expect((await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, key, body)).body.bill.id).toBe(
      res.body.bill.id,
    );
    expect(await count("bills")).toBe(1);

    const after = (await w.get(`/api/v1/counter-tabs/${tab.id}`)).body.tab;
    expect(after).toMatchObject({ status: "paid", billId: res.body.bill.id });
    expect(
      (await w.post(`/api/v1/counter-tabs/${tab.id}/items`, { productId: m.water.id, quantity: 1 }))
        .body.error.code,
    ).toBe("TAB_ALREADY_PAID");
    expect(
      (
        await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
          ...body,
          version: after.version,
        })
      ).status,
    ).toBe(409);
  });

  it("a tab opened with just a name goes on credit once a customer is picked at payment", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const t = await openTab(w, {
      customerName: "Sanjay",
      items: [{ productId: m.water.id, quantity: 2 }],
    });
    // No saved customer yet: credit is refused.
    const refused = await w.postIdem(`/api/v1/counter-tabs/${t.id}/close`, newKey(), {
      version: t.version,
      payments: [{ method: "credit", amountPaise: t.totalPaise }],
    });
    expect(refused.status).toBe(422);

    const c = (await w.post("/api/v1/customers", { name: "Sanjay Rao" })).body.customer;
    const paid = await w.postIdem(`/api/v1/counter-tabs/${t.id}/close`, newKey(), {
      version: t.version,
      customerId: c.id,
      payments: [{ method: "credit", amountPaise: t.totalPaise }],
    });
    expect(paid.status).toBe(201);
    expect(paid.body.bill).toMatchObject({ customerName: "Sanjay Rao" });
    const after = (await w.get(`/api/v1/customers/${c.id}`)).body.customer;
    expect(after.duePaise).toBe(t.totalPaise);
    expect((await w.get(`/api/v1/counter-tabs/${t.id}`)).body.tab).toMatchObject({
      status: "paid",
      customerId: c.id,
      customerName: "Sanjay Rao",
    });
  });

  it("refuses a stale version, wrong payments and an empty tab", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    await w.post(`/api/v1/counter-tabs/${tab.id}/items`, { productId: m.water.id, quantity: 1 });
    expect(
      (
        await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
          version: tab.version,
          payments: [{ method: "cash", amountPaise: 2_000 }],
        })
      ).body.error.code,
    ).toBe("VERSION_MISMATCH");
    expect(
      (
        await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
          version: tab.version + 1,
          payments: [{ method: "cash", amountPaise: 2_000 }],
        })
      ).body.error.code,
    ).toBe("PAYMENT_MISMATCH");
    const empty = await openTab(w, { customerName: "Nobody" });
    expect(
      (
        await w.postIdem(`/api/v1/counter-tabs/${empty.id}/close`, newKey(), {
          version: 1,
          payments: [],
        })
      ).body.error.code,
    ).toBe("EMPTY_TAB");
  });

  it("keeps the price an item was added at, even if the price list changes before payment", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    await a.patch(`/api/v1/products/${m.water.id}`, { sellingPricePaise: 9_900 });
    const res = await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
      version: tab.version,
      payments: [{ method: "upi", amountPaise: 2_000 }],
    });
    expect(res.status).toBe(201);
  });

  it("reopening a tab's bill puts the tab back to open", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    const bill = (
      await w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
        version: tab.version,
        payments: [{ method: "cash", amountPaise: 2_000 }],
      })
    ).body.bill;
    const re = await a.post(`/api/v1/bills/${bill.id}/reopen`, { reason: "Wrong items" });
    expect(re.body.counterOrderId).toBe(tab.id);
    const back = (await w.get(`/api/v1/counter-tabs/${tab.id}`)).body.tab;
    expect(back).toMatchObject({ status: "open", billId: null });
    expect((await w.get("/api/v1/counter-tabs")).body.items).toHaveLength(1);
  });
});

describe("moving a tab to a table", () => {
  it("moves all items (with their original prices) onto the session; one combined bill at close", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const a = await loginAs(ctx.app, "boss");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 2 }],
    });
    await a.patch(`/api/v1/products/${m.water.id}`, { sellingPricePaise: 9_900 });
    const session = (await w.post("/api/v1/sessions", { tableId: m.t1.id })).body.session;

    const moved = await w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, {
      sessionId: session.id,
      version: tab.version,
    });
    expect(moved.status).toBe(200);
    expect(moved.body.tab).toMatchObject({
      status: "transferred",
      transferredSessionId: session.id,
    });

    const s = (await w.get(`/api/v1/sessions/${session.id}`)).body.session;
    expect(s.customerName).toBe("Arjun"); // the session had no name, so it takes the tab's
    expect(s.items).toEqual([
      expect.objectContaining({
        productName: "Water",
        quantity: 2,
        unitPricePaise: 2_000,
        fromCounterTab: true,
        addedByName: "ravi",
      }),
    ]);

    ctx.clock.advanceMinutes(60);
    const close = await w.postIdem(`/api/v1/sessions/${session.id}/close`, newKey(), {
      version: s.version,
      payments: [{ method: "cash", amountPaise: 34_000 }],
    });
    expect(close.status).toBe(201);
    expect(
      close.body.bill.lines.map((l: { lineType: string; amountPaise: number }) => [
        l.lineType,
        l.amountPaise,
      ]),
    ).toEqual([
      ["table", 30_000],
      ["item", 4_000],
    ]);
    expect(await count("bills")).toBe(1);

    const auditTab = (await a.get(`/api/v1/audit-logs?entityType=counter_tab&entityId=${tab.id}`))
      .body.items[0];
    expect(auditTab).toMatchObject({ action: "counter_tab.transfer", userName: "ravi" });
    const auditSession = (
      await a.get(`/api/v1/audit-logs?entityType=session&entityId=${session.id}`)
    ).body.items.map((i: { action: string }) => i.action);
    expect(auditSession).toContain("session.items_from_tab");
  });

  it("keeps the session's own customer name, and refuses closed sessions, empty tabs and second transfers", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.cola.id, quantity: 1 }],
    });
    const s1 = (await w.post("/api/v1/sessions", { tableId: m.t1.id, walkInName: "Team Arjun" }))
      .body.session;
    const s2 = (await w.post("/api/v1/sessions", { tableId: m.t2.id })).body.session;
    await w.postIdem(`/api/v1/sessions/${s2.id}/close`, newKey(), { version: 1, payments: [] });
    expect(
      (await w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, { sessionId: s2.id })).body.error
        .code,
    ).toBe("SESSION_ALREADY_CLOSED");

    expect(
      (await w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, { sessionId: s1.id })).status,
    ).toBe(200);
    expect((await w.get(`/api/v1/sessions/${s1.id}`)).body.session.customerName).toBe("Team Arjun");
    expect(
      (await w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, { sessionId: s1.id })).body.error
        .code,
    ).toBe("TAB_TRANSFERRED");

    const empty = await openTab(w, { customerName: "Nobody" });
    expect(
      (await w.post(`/api/v1/counter-tabs/${empty.id}/transfer`, { sessionId: s1.id })).body.error
        .code,
    ).toBe("EMPTY_TAB");
  });

  it("a transfer racing a payment: exactly one wins", async () => {
    const w = await loginAs(ctx.app, "ravi");
    const tab = await openTab(w, {
      customerName: "Arjun",
      items: [{ productId: m.water.id, quantity: 1 }],
    });
    const s = (await w.post("/api/v1/sessions", { tableId: m.t1.id })).body.session;
    const [pay, move] = await Promise.all([
      w.postIdem(`/api/v1/counter-tabs/${tab.id}/close`, newKey(), {
        version: tab.version,
        payments: [{ method: "cash", amountPaise: 2_000 }],
      }),
      w.post(`/api/v1/counter-tabs/${tab.id}/transfer`, { sessionId: s.id }),
    ]);
    const statuses = [pay.status, move.status];
    expect(statuses.filter((x) => x === 409)).toHaveLength(1);
    const items = (await w.get(`/api/v1/sessions/${s.id}`)).body.session.items.length;
    expect(items + (await count("bills"))).toBe(1); // either on the table or billed, never both
  });
});
