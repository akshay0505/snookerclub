import type { z } from "zod";
import { badRequest } from "./errors.js";

/** Parses input with a Zod schema, or throws a 400 VALIDATION_FAILED error. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest("VALIDATION_FAILED", "Some fields are invalid", {
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}
