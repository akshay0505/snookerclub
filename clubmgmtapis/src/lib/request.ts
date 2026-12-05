import type { Request } from "express";
import type { Actor } from "../modules/audit/audit.js";

export function clientInfo(req: Request) {
  return { ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null };
}

export function actorOf(req: Request): Actor & { userId: string } {
  if (!req.user) throw new Error("actorOf called on an unauthenticated request");
  return { userId: req.user.id, requestId: String(req.id) };
}
