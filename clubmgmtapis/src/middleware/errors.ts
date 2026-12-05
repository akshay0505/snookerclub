import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../lib/errors.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found", details: {} } });
};

/** Renders every error as { error: { code, message, details } }. Never leaks internals. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let e: AppError;
  if (err instanceof AppError) {
    e = err;
  } else if (err?.type === "entity.parse.failed") {
    e = new AppError(400, "INVALID_JSON", "Request body is not valid JSON");
  } else if (err?.type === "entity.too.large") {
    e = new AppError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  } else {
    req.log?.error({ err }, "unhandled error");
    e = new AppError(500, "INTERNAL_ERROR", "Something went wrong. Please try again");
  }
  if (e.status === 429 && typeof e.details.retryAfterSeconds === "number") {
    res.setHeader("Retry-After", String(e.details.retryAfterSeconds));
  }
  if (res.headersSent) return;
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details } });
};
