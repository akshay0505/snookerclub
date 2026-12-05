/**
 * Counts failed logins per (username, IP). After `maxFailures` failures inside `windowMs`
 * further attempts are refused until the window ends. In-memory: correct for one API
 * container. If the API is ever scaled to several containers, move this to Postgres.
 */
export function createLoginLimiter(
  opts: { maxFailures?: number; windowMs?: number; now?: () => number } = {},
) {
  const maxFailures = opts.maxFailures ?? 5;
  const windowMs = opts.windowMs ?? 15 * 60_000;
  const now = opts.now ?? Date.now;
  const entries = new Map<string, { count: number; firstAt: number }>();

  const live = (key: string) => {
    const e = entries.get(key);
    if (e && now() - e.firstAt >= windowMs) {
      entries.delete(key);
      return undefined;
    }
    return e;
  };

  return {
    key: (username: string, ip: string) => `${username.trim().toLowerCase()}|${ip}`,

    /** Seconds the caller must wait, or 0 if an attempt is allowed. */
    retryAfterSeconds(key: string): number {
      const e = live(key);
      if (!e || e.count < maxFailures) return 0;
      return Math.ceil((e.firstAt + windowMs - now()) / 1000);
    },

    recordFailure(key: string): void {
      const e = live(key);
      if (e) e.count += 1;
      else entries.set(key, { count: 1, firstAt: now() });
      if (entries.size > 10_000) {
        for (const k of entries.keys()) live(k);
      }
    },

    reset(key: string): void {
      entries.delete(key);
    },
  };
}

export type LoginLimiter = ReturnType<typeof createLoginLimiter>;
