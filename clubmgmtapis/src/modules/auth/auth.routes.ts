import { Router } from "express";
import { z } from "zod";
import { clientInfo, actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, toCurrentUser, type Guards } from "../../middleware/guards.js";
import type { AuthService } from "./auth.service.js";
import { clearAuthCookies, REFRESH_COOKIE, setAuthCookies } from "./cookies.js";

const loginBody = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(1).max(200),
});

function meBody(u: ReturnType<typeof toCurrentUser>) {
  return { user: { ...u, lastLoginAt: u.lastLoginAt?.toISOString() ?? null } };
}

export function authRoutes(d: { guards: Guards; auth: AuthService; cookieSecure: boolean }) {
  const r = Router();
  const refreshToken = (cookies: Record<string, unknown> | undefined) => {
    const v = cookies?.[REFRESH_COOKIE];
    return typeof v === "string" ? v : undefined;
  };

  r.post("/login", d.guards.publicRoute(), async (req, res) => {
    const body = parse(loginBody, req.body);
    const { user, tokens } = await d.auth.login({ ...body, ...clientInfo(req) });
    setAuthCookies(res, d.cookieSecure, tokens);
    res.json(meBody(toCurrentUser(user)));
  });

  r.post("/refresh", d.guards.refreshCookie(), async (req, res) => {
    try {
      const { user, tokens } = await d.auth.refresh(refreshToken(req.cookies), clientInfo(req));
      setAuthCookies(res, d.cookieSecure, tokens);
      res.json(meBody(toCurrentUser(user)));
    } catch (e) {
      clearAuthCookies(res, d.cookieSecure);
      throw e;
    }
  });

  // Uses the refresh cookie (not the access cookie) so logout works even after the access token expired.
  r.post("/logout", d.guards.refreshCookie(), async (req, res) => {
    await d.auth.logout(refreshToken(req.cookies));
    clearAuthCookies(res, d.cookieSecure);
    res.status(204).end();
  });

  r.get("/me", d.guards.signedIn(), (req, res) => {
    res.json(meBody(currentUser(req)));
  });

  r.post("/change-password", d.guards.signedIn(), async (req, res) => {
    const body = parse(changePasswordBody, req.body);
    const { user, tokens } = await d.auth.changePassword(
      currentUser(req).id,
      body,
      clientInfo(req),
      actorOf(req),
    );
    setAuthCookies(res, d.cookieSecure, tokens);
    res.json(meBody(toCurrentUser(user)));
  });

  return r;
}
