import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { Db, Tx } from "../db/client.js";
import { idempotencyKeys } from "../db/schema.js";
import { badRequest, unprocessable } from "./errors.js";

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

export interface IdempotencyRequest {
  userId: string;
  key: string;
  endpoint: string;
  requestHash: string;
}

/** Reads the Idempotency-Key header (required) and fingerprints the request. */
export function idempotencyFrom(
  req: Request,
  userId: string,
  endpoint: string,
): IdempotencyRequest {
  const key = req.get("idempotency-key");
  if (!key || !KEY_RE.test(key)) {
    throw badRequest(
      "IDEMPOTENCY_KEY_REQUIRED",
      "An Idempotency-Key header (8 to 100 letters, digits, - or _) is required",
    );
  }
  const requestHash = createHash("sha256")
    .update(`${req.method} ${req.originalUrl}\n${JSON.stringify(req.body ?? null)}`)
    .digest("hex");
  return { userId, key, endpoint, requestHash };
}

/**
 * Runs `work` at most once per (user, key). The key row and the work commit in ONE transaction:
 * - A concurrent request with the same key blocks on the key insert until the first commits,
 *   then replays the stored response.
 * - If the work fails, everything rolls back (including the key), so a retry runs again.
 */
export async function runIdempotent<T>(
  db: Db,
  idem: IdempotencyRequest,
  status: number,
  work: (tx: Tx) => Promise<T>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(idempotencyKeys)
      .values({
        userId: idem.userId,
        key: idem.key,
        endpoint: idem.endpoint,
        requestHash: idem.requestHash,
      })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (inserted.length === 0) {
      const [row] = await tx
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, idem.userId), eq(idempotencyKeys.key, idem.key)))
        .limit(1);
      if (!row || row.endpoint !== idem.endpoint || row.requestHash !== idem.requestHash) {
        throw unprocessable(
          "IDEMPOTENCY_KEY_REUSED",
          "This Idempotency-Key was already used for a different request",
        );
      }
      return { status: row.responseStatus ?? 200, body: row.responseBody as T, replayed: true };
    }

    const body = await work(tx);
    await tx
      .update(idempotencyKeys)
      .set({ responseStatus: status, responseBody: body as object, updatedAt: new Date() })
      .where(and(eq(idempotencyKeys.userId, idem.userId), eq(idempotencyKeys.key, idem.key)));
    return { status, body, replayed: false };
  });
}
