"use client";

import { useMemo, useState } from "react";

/**
 * The same request body keeps the same Idempotency-Key, so a retry after a lost response
 * (or a double tap) can never create a second bill. A changed body gets a new key.
 */
export function useIdempotencyKey(body: unknown) {
  const json = JSON.stringify(body);
  const [round, setRound] = useState(0);
  const key = useMemo(() => {
    void json;
    void round;
    return crypto.randomUUID();
  }, [json, round]);
  return {
    key,
    /** Call after a success so the next sale with an identical cart gets a fresh key. */
    reset: () => setRound((r) => r + 1),
  };
}
