import { and, asc, eq, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { users, type Role, type User } from "../../db/schema.js";

export const usersRepo = {
  async findById(db: Executor, id: string): Promise<User | undefined> {
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return row;
  },

  async findByIdForUpdate(db: Executor, id: string): Promise<User | undefined> {
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1).for("update");
    return row;
  },

  async findByUsername(db: Executor, username: string): Promise<User | undefined> {
    const [row] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = ${username.trim().toLowerCase()}`)
      .limit(1);
    return row;
  },

  list(db: Executor): Promise<User[]> {
    return db.select().from(users).orderBy(asc(users.name));
  },

  async insert(
    db: Executor,
    values: {
      name: string;
      username: string;
      passwordHash: string;
      role: Role;
      mustChangePassword: boolean;
      createdBy: string | null;
    },
  ): Promise<User> {
    const [row] = await db.insert(users).values(values).returning();
    return row!;
  },

  async update(
    db: Executor,
    id: string,
    values: Partial<
      Pick<
        User,
        "name" | "role" | "isActive" | "passwordHash" | "mustChangePassword" | "lastLoginAt"
      >
    >,
  ): Promise<User> {
    const [row] = await db
      .update(users)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return row!;
  },

  /** Locks every active admin row so two admins cannot demote each other at the same time. */
  async lockActiveAdminIds(db: Executor): Promise<string[]> {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
      .for("update");
    return rows.map((r) => r.id);
  },
};

/** Safe shape for API responses and audit snapshots. Never includes the password hash. */
export function publicUser(u: User) {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}
