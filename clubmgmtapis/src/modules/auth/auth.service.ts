import { randomUUID } from "node:crypto";
import type { Db, Executor } from "../../db/client.js";
import type { User } from "../../db/schema.js";
import { tooManyRequests, unauthorized, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { usersRepo } from "../users/users.repo.js";
import type { LoginLimiter } from "./login-limiter.js";
import { burnVerifyTime, hashPassword, passwordProblem, verifyPassword } from "./passwords.js";
import { refreshTokensRepo } from "./refresh-tokens.repo.js";
import type { TokenService } from "./tokens.js";

export interface IssuedTokens {
  accessToken: string;
  accessTtlMs: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

const WRONG_CREDENTIALS = () => unauthorized("INVALID_CREDENTIALS", "Wrong username or password");

export function createAuthService(deps: { db: Db; tokens: TokenService; limiter: LoginLimiter }) {
  const { db, tokens, limiter } = deps;

  async function issue(
    tx: Executor,
    user: User,
    familyId: string,
    client: ClientInfo,
  ): Promise<IssuedTokens & { jti: string }> {
    const jti = randomUUID();
    const refreshExpiresAt = tokens.refreshExpiry();
    await refreshTokensRepo.insert(tx, {
      jti,
      userId: user.id,
      familyId,
      expiresAt: refreshExpiresAt,
      ip: client.ip,
      userAgent: client.userAgent?.slice(0, 300) ?? null,
    });
    return {
      jti,
      accessToken: await tokens.signAccess({ userId: user.id, role: user.role }),
      accessTtlMs: tokens.accessTtlMs,
      refreshToken: await tokens.signRefresh({ userId: user.id, jti, familyId }, refreshExpiresAt),
      refreshExpiresAt,
    };
  }

  return {
    async login(input: { username: string; password: string } & ClientInfo) {
      const key = limiter.key(input.username, input.ip ?? "unknown");
      const wait = limiter.retryAfterSeconds(key);
      if (wait > 0) {
        throw tooManyRequests("Too many failed attempts. Please wait and try again", {
          retryAfterSeconds: wait,
        });
      }

      const user = await usersRepo.findByUsername(db, input.username);
      const ok = user
        ? await verifyPassword(user.passwordHash, input.password)
        : (await burnVerifyTime(input.password), false);
      if (!user || !ok || !user.isActive) {
        limiter.recordFailure(key);
        throw WRONG_CREDENTIALS();
      }
      limiter.reset(key);

      return db.transaction(async (tx) => {
        const updated = await usersRepo.update(tx, user.id, { lastLoginAt: new Date() });
        const issued = await issue(tx, updated, randomUUID(), input);
        return { user: updated, tokens: issued };
      });
    },

    /**
     * Rotates a refresh token. Presenting an already-used token revokes its whole family
     * (likely theft). The revocation is committed before the 401 is thrown.
     */
    async refresh(token: string | undefined, client: ClientInfo) {
      const claims = await tokens.verifyRefresh(token);
      if (!claims) throw unauthorized("REFRESH_INVALID", "Please log in again");

      const outcome = await db.transaction(async (tx) => {
        const row = await refreshTokensRepo.findForUpdate(tx, claims.jti);
        if (!row || row.userId !== claims.userId || row.familyId !== claims.familyId)
          return { kind: "invalid" as const };
        if (row.revokedAt) return { kind: "invalid" as const };
        if (row.usedAt) {
          await refreshTokensRepo.revokeFamily(tx, row.familyId);
          await writeAudit(tx, {
            userId: row.userId,
            entityType: "user",
            entityId: row.userId,
            action: "auth.refresh_reuse_detected",
            after: { familyId: row.familyId, ip: client.ip },
          });
          return { kind: "reused" as const };
        }
        if (row.expiresAt.getTime() <= Date.now()) return { kind: "invalid" as const };

        const user = await usersRepo.findById(tx, row.userId);
        if (!user || !user.isActive) {
          await refreshTokensRepo.revokeFamily(tx, row.familyId);
          return { kind: "invalid" as const };
        }
        const issued = await issue(tx, user, row.familyId, client);
        await refreshTokensRepo.markUsed(tx, row.jti, issued.jti);
        return { kind: "ok" as const, user, tokens: issued };
      });

      if (outcome.kind !== "ok") throw unauthorized("REFRESH_INVALID", "Please log in again");
      return { user: outcome.user, tokens: outcome.tokens };
    },

    async logout(token: string | undefined): Promise<void> {
      const claims = await tokens.verifyRefresh(token);
      if (claims) await refreshTokensRepo.revokeFamily(db, claims.familyId);
    },

    /** Changes the password, logs out every other device, and returns fresh tokens for this one. */
    async changePassword(
      userId: string,
      input: { currentPassword: string; newPassword: string },
      client: ClientInfo,
      actor: Actor,
    ) {
      const user = await usersRepo.findById(db, userId);
      if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
        throw unprocessable("WRONG_CURRENT_PASSWORD", "Current password is wrong");
      }
      if (input.currentPassword === input.newPassword) {
        throw unprocessable(
          "PASSWORD_UNCHANGED",
          "New password must be different from the current one",
        );
      }
      const problem = passwordProblem(input.newPassword, user.username);
      if (problem) throw unprocessable("WEAK_PASSWORD", problem);
      const passwordHash = await hashPassword(input.newPassword);

      return db.transaction(async (tx) => {
        const updated = await usersRepo.update(tx, user.id, {
          passwordHash,
          mustChangePassword: false,
        });
        await refreshTokensRepo.revokeAllForUser(tx, user.id);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "user",
          entityId: user.id,
          action: "user.password_changed",
        });
        const issued = await issue(tx, updated, randomUUID(), client);
        return { user: updated, tokens: issued };
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
