import type { RequestHandler } from "express";
import { forbidden } from "../lib/errors.js";

export const CSRF_HEADER = "x-requested-with";
export const CSRF_HEADER_VALUE = "snooker-web";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * State-changing requests must come from an allowed Origin AND carry the custom header.
 * Browsers cannot add that header cross-site without a CORS preflight, which we refuse.
 */
export function csrfGuard(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get("origin");
    if (!origin || !allowed.has(origin)) {
      return next(forbidden("ORIGIN_NOT_ALLOWED", "Request origin is not allowed"));
    }
    if (req.get(CSRF_HEADER) !== CSRF_HEADER_VALUE) {
      return next(forbidden("CSRF_HEADER_MISSING", "Missing required request header"));
    }
    next();
  };
}
