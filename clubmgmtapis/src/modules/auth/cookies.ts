import type { CookieOptions, Response } from "express";

export const ACCESS_COOKIE = "sc_at";
export const REFRESH_COOKIE = "sc_rt";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

/**
 * How the login cookies are sent.
 * - lax (default): web and API on the same site (app.example.in + api.example.in).
 * - none: web and API on different sites (e.g. the API on its *.run.app address). Needs Secure.
 *   Also marked Partitioned (CHIPS), so browsers that block ordinary third-party cookies can
 *   still keep them, scoped to the web app's site. Some browsers (notably Safari) may still
 *   refuse cross-site cookies; the same-site setup is the robust one.
 */
export interface CookiePolicy {
  secure: boolean;
  sameSite: "lax" | "none";
}

function base(p: CookiePolicy): CookieOptions {
  return {
    httpOnly: true,
    secure: p.secure,
    sameSite: p.sameSite,
    ...(p.sameSite === "none" ? { partitioned: true } : {}),
  };
}

export function setAuthCookies(
  res: Response,
  policy: CookiePolicy,
  t: { accessToken: string; accessTtlMs: number; refreshToken: string; refreshExpiresAt: Date },
): void {
  res.cookie(ACCESS_COOKIE, t.accessToken, { ...base(policy), path: "/", maxAge: t.accessTtlMs });
  res.cookie(REFRESH_COOKIE, t.refreshToken, {
    ...base(policy),
    path: REFRESH_COOKIE_PATH,
    expires: t.refreshExpiresAt,
  });
}

export function clearAuthCookies(res: Response, policy: CookiePolicy): void {
  res.clearCookie(ACCESS_COOKIE, { ...base(policy), path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...base(policy), path: REFRESH_COOKIE_PATH });
}
