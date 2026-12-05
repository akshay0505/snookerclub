import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Formats an ISO timestamp in the club's time zone. */
export function formatDateTime(iso: string | null | undefined, timeZone = "Asia/Kolkata") {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));
}

/** A readable random temporary password, generated in the browser. */
export function generateTempPassword() {
  const words = [
    "Cue",
    "Baize",
    "Pocket",
    "Break",
    "Red",
    "Pink",
    "Black",
    "Chalk",
    "Rail",
    "Spin",
  ];
  const pick = () => words[crypto.getRandomValues(new Uint32Array(1))[0]! % words.length];
  const num = 100 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900);
  return `${pick()}-${pick()}-${num}`;
}

/** Only allow same-site relative paths as a post-login destination. */
export function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login")
    ? next
    : "/";
}

/** 1 → "1 item", 3 → "3 items" */
export function itemsLabel(n: number) {
  return `${n} ${n === 1 ? "item" : "items"}`;
}
