import type { CookieOptions, Response } from "express";

export const ACCESS_COOKIE = "sc_at";
export const REFRESH_COOKIE = "sc_rt";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

function base(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: "lax" };
}

export function setAuthCookies(
  res: Response,
  secure: boolean,
  t: { accessToken: string; accessTtlMs: number; refreshToken: string; refreshExpiresAt: Date },
): void {
  res.cookie(ACCESS_COOKIE, t.accessToken, { ...base(secure), path: "/", maxAge: t.accessTtlMs });
  res.cookie(REFRESH_COOKIE, t.refreshToken, {
    ...base(secure),
    path: REFRESH_COOKIE_PATH,
    expires: t.refreshExpiresAt,
  });
}

export function clearAuthCookies(res: Response, secure: boolean): void {
  res.clearCookie(ACCESS_COOKIE, { ...base(secure), path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...base(secure), path: REFRESH_COOKIE_PATH });
}
