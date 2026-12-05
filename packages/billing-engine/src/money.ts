const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** 37500 → "₹375", 13333 → "₹133.33", -5000 → "-₹50". */
export function formatPaise(paise: number): string {
  const abs = Math.abs(paise);
  const text = abs % 100 === 0 ? inrWhole.format(abs / 100) : inr.format(abs / 100);
  return `${paise < 0 ? "-" : ""}₹${text}`;
}

/** "200.5" → 20050. Returns null for anything that is not a non-negative amount with at most 2 decimals. */
export function parseRupeesToPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, "");
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
