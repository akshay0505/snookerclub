interface PgLikeError {
  code?: string;
  constraint?: string;
  cause?: PgLikeError;
}

/** Drizzle wraps pg errors; look at the error and its cause. */
function pgError(e: unknown): PgLikeError | undefined {
  const err = e as PgLikeError | undefined;
  if (err?.code) return err;
  if (err?.cause?.code) return err.cause;
  return undefined;
}

export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const pg = pgError(e);
  return pg?.code === "23505" && (!constraint || pg.constraint === constraint);
}
