import { errors as joseErrors, jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../../lib/errors.js";
import type { Role } from "../../db/schema.js";

const ISSUER = "snooker-api";
const ACCESS_AUD = "sc-access";
const REFRESH_AUD = "sc-refresh";

export interface TokenConfig {
  accessSecret: string;
  refreshSecret: string;
  accessTtlMin: number;
  refreshTtlDays: number;
  now?: () => Date;
}

export interface AccessClaims {
  userId: string;
  role: Role;
}

export interface RefreshClaims {
  userId: string;
  jti: string;
  familyId: string;
}

export type TokenService = ReturnType<typeof createTokenService>;

export function createTokenService(cfg: TokenConfig) {
  const accessKey = new TextEncoder().encode(cfg.accessSecret);
  const refreshKey = new TextEncoder().encode(cfg.refreshSecret);
  const now = cfg.now ?? (() => new Date());
  const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

  return {
    accessTtlMs: cfg.accessTtlMin * 60_000,

    refreshExpiry(): Date {
      return new Date(now().getTime() + cfg.refreshTtlDays * 86_400_000);
    },

    async signAccess(claims: AccessClaims): Promise<string> {
      const iat = seconds(now());
      return new SignJWT({ role: claims.role })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(claims.userId)
        .setIssuer(ISSUER)
        .setAudience(ACCESS_AUD)
        .setIssuedAt(iat)
        .setExpirationTime(iat + cfg.accessTtlMin * 60)
        .sign(accessKey);
    },

    async verifyAccess(token: string): Promise<AccessClaims> {
      try {
        const { payload } = await jwtVerify(token, accessKey, {
          issuer: ISSUER,
          audience: ACCESS_AUD,
          algorithms: ["HS256"],
          currentDate: now(),
        });
        if (typeof payload.sub !== "string") throw unauthorized();
        return { userId: payload.sub, role: payload.role as Role };
      } catch (e) {
        if (e instanceof joseErrors.JWTExpired)
          throw unauthorized("TOKEN_EXPIRED", "Session expired");
        throw unauthorized();
      }
    },

    async signRefresh(claims: RefreshClaims, expiresAt: Date): Promise<string> {
      return new SignJWT({ fid: claims.familyId })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(claims.userId)
        .setJti(claims.jti)
        .setIssuer(ISSUER)
        .setAudience(REFRESH_AUD)
        .setIssuedAt(seconds(now()))
        .setExpirationTime(seconds(expiresAt))
        .sign(refreshKey);
    },

    /** Returns the claims, or null when the token is missing, forged or expired. */
    async verifyRefresh(token: string | undefined): Promise<RefreshClaims | null> {
      if (!token) return null;
      try {
        const { payload } = await jwtVerify(token, refreshKey, {
          issuer: ISSUER,
          audience: REFRESH_AUD,
          algorithms: ["HS256"],
          currentDate: now(),
        });
        if (
          typeof payload.sub !== "string" ||
          typeof payload.jti !== "string" ||
          typeof payload.fid !== "string"
        ) {
          return null;
        }
        return { userId: payload.sub, jti: payload.jti, familyId: payload.fid };
      } catch {
        return null;
      }
    },
  };
}
