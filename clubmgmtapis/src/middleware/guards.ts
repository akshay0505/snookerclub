import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Role, User } from "../db/schema.js";
import type { Executor } from "../db/client.js";
import { forbidden, unauthorized } from "../lib/errors.js";
import type { TokenService } from "../modules/auth/tokens.js";
import { ACCESS_COOKIE } from "../modules/auth/cookies.js";
import { usersRepo } from "../modules/users/users.repo.js";

/** Marker read by the route-table test: every route's first handler must carry one. */
export const ACCESS_RULE = Symbol.for("snooker.accessRule");

export type AccessRule =
  | { kind: "public" }
  | { kind: "refresh-cookie" }
  | { kind: "signed-in"; allowPendingPasswordChange: true }
  | { kind: "roles"; roles: Role[] };

export type GuardedHandler = RequestHandler & { [ACCESS_RULE]: AccessRule };

export interface CurrentUser {
  id: string;
  name: string;
  username: string;
  role: Role;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: CurrentUser;
    }
  }
}

export function toCurrentUser(u: User): CurrentUser {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
  };
}

function mark(rule: AccessRule, fn: RequestHandler): GuardedHandler {
  return Object.assign(fn, { [ACCESS_RULE]: rule });
}

/** Must be called by handlers behind a role guard. */
export function currentUser(req: Request): CurrentUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function createGuards(deps: { db: Executor; tokens: TokenService }) {
  /** Verifies the access cookie, then loads the user. Role and active flag come from the DB. */
  async function authenticate(req: Request): Promise<CurrentUser> {
    const token: unknown = req.cookies?.[ACCESS_COOKIE];
    if (typeof token !== "string" || !token) throw unauthorized();
    const claims = await deps.tokens.verifyAccess(token);
    const user = await usersRepo.findById(deps.db, claims.userId);
    if (!user || !user.isActive)
      throw unauthorized("ACCOUNT_INACTIVE", "This account is not active");
    return toCurrentUser(user);
  }

  return {
    publicRoute(): GuardedHandler {
      return mark({ kind: "public" }, (_req, _res, next) => next());
    },

    /** Authenticated by the refresh cookie inside the handler (refresh, logout). */
    refreshCookie(): GuardedHandler {
      return mark({ kind: "refresh-cookie" }, (_req, _res, next) => next());
    },

    /** Any active user, including one who still has to change a temporary password. */
    signedIn(): GuardedHandler {
      return mark(
        { kind: "signed-in", allowPendingPasswordChange: true },
        async (req: Request, _res: Response, next: NextFunction) => {
          req.user = await authenticate(req);
          next();
        },
      );
    },

    requireRole(...roles: [Role, ...Role[]]): GuardedHandler {
      return mark(
        { kind: "roles", roles },
        async (req: Request, _res: Response, next: NextFunction) => {
          const user = await authenticate(req);
          if (user.mustChangePassword) {
            throw forbidden("PASSWORD_CHANGE_REQUIRED", "Please change your password first");
          }
          if (!roles.includes(user.role)) throw forbidden();
          req.user = user;
          next();
        },
      );
    },
  };
}

export type Guards = ReturnType<typeof createGuards>;
