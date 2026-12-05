import type { Db } from "../../db/client.js";
import type { Role } from "../../db/schema.js";
import { conflict, notFound, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { hashPassword, passwordProblem } from "../auth/passwords.js";
import { refreshTokensRepo } from "../auth/refresh-tokens.repo.js";
import { publicUser, usersRepo } from "./users.repo.js";

function isUniqueViolation(e: unknown): boolean {
  const code =
    (e as { code?: string; cause?: { code?: string } })?.code ??
    (e as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

async function checkedHash(password: string, username: string): Promise<string> {
  const problem = passwordProblem(password, username);
  if (problem) throw unprocessable("WEAK_PASSWORD", problem);
  return hashPassword(password);
}

export function createUsersService(deps: { db: Db }) {
  const { db } = deps;

  return {
    async list() {
      return (await usersRepo.list(db)).map(publicUser);
    },

    async create(
      input: { name: string; username: string; role: Role; temporaryPassword: string },
      actor: Actor,
    ) {
      const passwordHash = await checkedHash(input.temporaryPassword, input.username);
      try {
        return await db.transaction(async (tx) => {
          const user = await usersRepo.insert(tx, {
            name: input.name,
            username: input.username,
            role: input.role,
            passwordHash,
            mustChangePassword: true,
            createdBy: actor.userId,
          });
          await writeAudit(tx, {
            userId: actor.userId,
            requestId: actor.requestId,
            entityType: "user",
            entityId: user.id,
            action: "user.create",
            after: publicUser(user),
          });
          return publicUser(user);
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("USERNAME_TAKEN", "This username is already in use");
        throw e;
      }
    },

    async update(
      id: string,
      patch: { name?: string; role?: Role; isActive?: boolean },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const before = await usersRepo.findByIdForUpdate(tx, id);
        if (!before) throw notFound("User");

        const losesAdmin =
          before.role === "admin" &&
          before.isActive &&
          ((patch.role !== undefined && patch.role !== "admin") || patch.isActive === false);
        if (losesAdmin) {
          const admins = await usersRepo.lockActiveAdminIds(tx);
          if (admins.length <= 1) {
            throw unprocessable("LAST_ADMIN", "There must always be at least one active admin");
          }
        }
        if (patch.isActive === false && id === actor.userId) {
          throw unprocessable("CANNOT_DEACTIVATE_SELF", "You cannot deactivate your own account");
        }

        const after = await usersRepo.update(tx, id, patch);
        if (patch.isActive === false) await refreshTokensRepo.revokeAllForUser(tx, id);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "user",
          entityId: id,
          action: "user.update",
          before: publicUser(before),
          after: publicUser(after),
        });
        return publicUser(after);
      });
    },

    async resetPassword(id: string, temporaryPassword: string, actor: Actor) {
      const target = await usersRepo.findById(db, id);
      if (!target) throw notFound("User");
      const passwordHash = await checkedHash(temporaryPassword, target.username);
      return db.transaction(async (tx) => {
        const after = await usersRepo.update(tx, id, { passwordHash, mustChangePassword: true });
        await refreshTokensRepo.revokeAllForUser(tx, id);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "user",
          entityId: id,
          action: "user.reset_password",
        });
        return publicUser(after);
      });
    },
  };
}

export type UsersService = ReturnType<typeof createUsersService>;
