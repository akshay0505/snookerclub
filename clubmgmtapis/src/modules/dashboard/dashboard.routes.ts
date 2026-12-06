import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Db } from "../../db/client.js";
import { CASH_ENTRY_TYPES } from "../../db/schema.js";
import { badRequest } from "../../lib/errors.js";
import { idParam, paise, positivePaise, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import type { Analytics } from "./analytics.js";
import type { ClosingService } from "./closing.js";
import { loadCtx, type DashCtx } from "./context.js";
import { CREDIT_FILTERS, type CreditDashboard } from "./credit.js";
import type { Insights } from "./insights.js";

const isoDate = z.iso.date("Use a date like 2026-03-10");
const range = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const granular = range.extend({ granularity: z.enum(["day", "month"]).default("day") });
const creditList = z.object({
  filter: z.enum(CREDIT_FILTERS).default("all"),
  bucket: z.enum(["d0_7", "d8_30", "d31_60", "d61"]).optional(),
});
const followupList = z.object({
  status: z.enum(["open", "done"]).default("open"),
  due: z.enum(["0", "1"]).default("0"),
});
const note = z.string().trim().min(1, "Write a note").max(300);
const followupBody = z.object({
  customerId: z.uuid(),
  note,
  promisedOn: isoDate.nullable().default(null),
});
const followupPatch = z
  .object({
    status: z.literal("done").optional(),
    note: note.optional(),
    promisedOn: isoDate.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
const closeBody = z.object({
  countedCashPaise: paise,
  notes: z.string().trim().max(300).nullish(),
});
const cashBody = z.object({
  businessDate: isoDate.optional(),
  type: z.enum(CASH_ENTRY_TYPES),
  amountPaise: positivePaise,
  reason: z.string().trim().max(200).nullish(),
});
const customersQuery = z.object({ days: z.enum(["30", "90"]).default("30") });

function dateParam(raw: unknown) {
  const r = isoDate.safeParse(raw);
  if (!r.success) throw badRequest("BAD_DATE", "Use a date like 2026-03-10");
  return r.data;
}

/** Owner dashboard, credit recovery and day-end closing. Admin only, every route. */
export function dashboardRoutes(d: {
  guards: Guards;
  db: Db;
  now: () => Date;
  analytics: Analytics;
  credit: CreditDashboard;
  insights: Insights;
  closing: ClosingService;
}) {
  const r = Router();
  const admin = () => d.guards.requireRole("admin");
  const ctx = () => loadCtx(d.db, d.now());
  /** A read-only report: never cached by the browser (figures change minute to minute). */
  const report = (path: string, fn: (c: DashCtx, req: Request) => Promise<unknown>) =>
    r.get(path, admin(), async (req: Request, res: Response) => {
      res.setHeader("Cache-Control", "no-store");
      res.json(await fn(await ctx(), req));
    });

  report("/dashboard/today", (c) => d.analytics.today(c));
  report("/dashboard/revenue", (c, req) => d.analytics.revenue(c, parse(granular, req.query)));
  report("/dashboard/revenue/weekday-pattern", (c) => d.analytics.weekdayPattern(c));
  report("/dashboard/payment-mix", (c, req) => d.analytics.paymentMix(c, parse(range, req.query)));
  report("/dashboard/credit/overview", (c) => d.credit.overview(c));
  report("/dashboard/credit/customers", (c, req) =>
    d.credit.customers(c, parse(creditList, req.query)),
  );
  report("/dashboard/credit/history", (c, req) =>
    d.analytics.creditHistory(c, parse(granular, req.query)),
  );
  report("/dashboard/credit/customers/:id/history", (c, req) =>
    d.credit.customerHistory(c, idParam(req.params.id, "Customer")),
  );
  report("/dashboard/credit/writeoff-candidates", (c) => d.credit.writeoffCandidates(c));
  report("/dashboard/credit/followups", (c, req) => {
    const q = parse(followupList, req.query);
    return d.credit.listFollowups(c, { status: q.status, due: q.due === "1" });
  });
  report("/dashboard/insights", (c) => d.insights.cards(c));
  report("/dashboard/utilisation", (c, req) => d.analytics.utilisation(c, parse(range, req.query)));
  report("/dashboard/peak-hours", (c, req) => d.analytics.peakHours(c, parse(range, req.query)));
  report("/dashboard/yield", (c, req) => d.analytics.yield(c, parse(range, req.query)));
  report("/dashboard/sessions-summary", (c, req) =>
    d.analytics.sessionsSummary(c, parse(range, req.query)),
  );
  report("/dashboard/items", (c, req) => d.analytics.items(c, parse(range, req.query)));
  report("/dashboard/stock-outlook", (c) => d.analytics.stockOutlook(c));
  report("/dashboard/customers", (c, req) =>
    d.analytics.customers(c, { days: Number(parse(customersQuery, req.query).days) }),
  );
  report("/dashboard/memberships", (c, req) => d.analytics.memberships(c, parse(range, req.query)));
  report("/dashboard/discounts", (c, req) => d.analytics.discounts(c, parse(range, req.query)));
  report("/dashboard/rounding", (c, req) => d.analytics.rounding(c, parse(range, req.query)));
  report("/dashboard/watchlist", (c) => d.analytics.watchlist(c));

  r.post("/dashboard/credit/followups", admin(), async (req, res) => {
    res
      .status(201)
      .json(await d.credit.addFollowup(await ctx(), parse(followupBody, req.body), actorOf(req)));
  });
  r.patch("/dashboard/credit/followups/:id", admin(), async (req, res) => {
    res.json(
      await d.credit.updateFollowup(
        await ctx(),
        idParam(req.params.id, "Follow-up"),
        parse(followupPatch, req.body),
        actorOf(req),
      ),
    );
  });

  report("/day-closings", (c) => d.closing.history(c, 60));
  report("/day-closing/:date", (c, req) => d.closing.view(c, dateParam(req.params.date)));
  r.post("/day-closing/:date", admin(), async (req, res) => {
    const b = parse(closeBody, req.body);
    res.json(
      await d.closing.close(
        await ctx(),
        dateParam(req.params.date),
        { countedCashPaise: b.countedCashPaise, notes: b.notes?.trim() || null },
        actorOf(req),
      ),
    );
  });
  r.post("/day-closing/:date/reopen", admin(), async (req, res) => {
    const b = parse(z.object({ reason }), req.body);
    res.json(
      await d.closing.reopen(await ctx(), dateParam(req.params.date), b.reason, actorOf(req)),
    );
  });
  r.post("/cash-entries", admin(), async (req, res) => {
    const b = parse(cashBody, req.body);
    res
      .status(201)
      .json(
        await d.closing.addCashEntry(
          await ctx(),
          { ...b, reason: b.reason?.trim() || null },
          actorOf(req),
        ),
      );
  });

  return r;
}
