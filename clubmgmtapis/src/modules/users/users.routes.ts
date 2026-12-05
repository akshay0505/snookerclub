import { Router } from "express";
import { z } from "zod";
import { ROLES } from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import type { UsersService } from "./users.service.js";

const name = z.string().trim().min(1, "Name is required").max(80);
const createBody = z.object({
  name,
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{3,32}$/, "3 to 32 letters, digits, dot, dash or underscore"),
  role: z.enum(ROLES),
  temporaryPassword: z.string().min(1).max(200),
});
const patchBody = z
  .object({
    name: name.optional(),
    role: z.enum(ROLES).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
const resetBody = z.object({ temporaryPassword: z.string().min(1).max(200) });

function userId(raw: unknown): string {
  const r = z.uuid().safeParse(raw);
  if (!r.success) throw notFound("User");
  return r.data;
}

export function usersRoutes(d: { guards: Guards; users: UsersService }) {
  const r = Router();

  r.get("/", d.guards.requireRole("admin"), async (_req, res) => {
    res.json({ items: await d.users.list() });
  });

  r.post("/", d.guards.requireRole("admin"), async (req, res) => {
    const body = parse(createBody, req.body);
    res.status(201).json({ user: await d.users.create(body, actorOf(req)) });
  });

  r.patch("/:id", d.guards.requireRole("admin"), async (req, res) => {
    const body = parse(patchBody, req.body);
    res.json({ user: await d.users.update(userId(req.params.id), body, actorOf(req)) });
  });

  r.post("/:id/reset-password", d.guards.requireRole("admin"), async (req, res) => {
    const body = parse(resetBody, req.body);
    res.json({
      user: await d.users.resetPassword(
        userId(req.params.id),
        body.temporaryPassword,
        actorOf(req),
      ),
    });
  });

  return r;
}
