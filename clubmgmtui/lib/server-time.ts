"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Timers must follow the server clock, not the phone's (which may be wrong).
 * Each API response carries `serverNow`; we remember the offset and tick locally.
 */
export function useServerNow(serverNow: string | undefined, tickMs = 1000) {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (serverNow) offset.current = Date.parse(serverNow) - Date.now();
    setNow(Date.now() + offset.current);
  }, [serverNow]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + offset.current), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);

  return now;
}

/** 3725 → "1:02:05", 125 → "2:05" */
export function formatDuration(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/** 3725 → "01:02" (hours:minutes, no seconds). */
export function formatHoursMinutes(totalSeconds: number) {
  const m = Math.floor(Math.max(0, totalSeconds) / 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Seconds played across segments, with any running segment counted up to `now`. */
export function playedSeconds(
  segments: { startedAt: string; endedAt: string | null }[],
  now: number,
) {
  return segments.reduce((sum, s) => {
    const end = s.endedAt ? Date.parse(s.endedAt) : now;
    return sum + Math.max(0, Math.floor((end - Date.parse(s.startedAt)) / 1000));
  }, 0);
}
