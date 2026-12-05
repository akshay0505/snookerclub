import { z } from "zod";
import { notFound } from "./errors.js";

/** Path ids that are not UUIDs are simply "not found". */
export function idParam(raw: unknown, what: string): string {
  const r = z.uuid().safeParse(raw);
  if (!r.success) throw notFound(what);
  return r.data;
}

/** Whole rupees or paise: the API speaks integer paise only. */
export const paise = z.number().int("Must be whole paise").min(0).max(100_000_000);
export const positivePaise = z.number().int("Must be whole paise").min(1).max(100_000_000);
export const reason = z
  .string()
  .trim()
  .min(3, "Please give a reason (at least 3 characters)")
  .max(300);
