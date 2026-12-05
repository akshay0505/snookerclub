import { Router } from "express";
import { z } from "zod";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import { INSIGHT_DEFAULTS } from "./settings.repo.js";
import type { SettingsService } from "./settings.service.js";

const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "Use HH:MM, for example 10:00");
const insightKeys = Object.keys(INSIGHT_DEFAULTS) as [keyof typeof INSIGHT_DEFAULTS];
const insightSettings = z
  .record(z.enum(insightKeys), z.number().min(0).max(100_000_000))
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const patchBody = z
  .object({
    clubName: z.string().trim().min(1).max(80).optional(),
    timezone: z.string().refine(isTimeZone, "Unknown time zone").optional(),
    businessDayCutoffHour: z.number().int().min(0).max(23).optional(),
    billPrefix: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{1,6}$/, "1 to 6 capital letters or digits")
      .optional(),
    allowNegativeStock: z.boolean().optional(),
    /** Both together, or both null for "open 24 hours". */
    openingHours: z.object({ opening: hhmm, closing: hhmm }).nullable().optional(),
    creditOverdueDays: z.number().int().min(1).max(365).optional(),
    creditTargetPaise: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
    insightSettings: insightSettings.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export function settingsRoutes(d: { guards: Guards; settings: SettingsService }) {
  const r = Router();

  // Any signed-in user, including one who must still change a password (the shell shows the club name).
  r.get("/", d.guards.signedIn(), async (_req, res) => {
    res.json({ settings: await d.settings.get() });
  });

  r.patch("/", d.guards.requireRole("admin"), async (req, res) => {
    const body = parse(patchBody, req.body);
    res.json({ settings: await d.settings.update(body, actorOf(req)) });
  });

  return r;
}
