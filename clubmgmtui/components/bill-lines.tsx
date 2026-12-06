import type { BillLine } from "@/lib/types";
import { Money } from "./money";

function roundingNote(line: BillLine) {
  const r = line.meta.rounding as
    | {
        actualMinutes: number;
        billedMinutes: number;
        stepMinutes: number;
        mode: string;
        minChargeApplied: boolean;
        minChargeMinutes: number;
      }
    | undefined;
  if (!r || r.actualMinutes === r.billedMinutes) return null;
  return r.minChargeApplied
    ? `Played ${r.actualMinutes} min · minimum charge ${r.minChargeMinutes} min`
    : `Played ${r.actualMinutes} min · rounded ${r.mode === "up" ? "up" : "to nearest"} ${r.stepMinutes} min`;
}

export function BillLines({ lines }: { lines: BillLine[] }) {
  return (
    <ul className="grid gap-2 text-sm">
      {lines.map((l, i) => {
        const rate = l.lineType === "table" ? (l.meta.ratePerHourPaise as number) : null;
        const note = l.lineType === "table" ? roundingNote(l) : null;
        return (
          <li key={l.id ?? i} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p
                className={
                  l.lineType === "adjustment"
                    ? "font-medium text-warning"
                    : l.lineType === "discount" || l.lineType === "free_minutes"
                      ? "font-medium text-primary"
                      : "font-medium"
                }
              >
                {l.description}
              </p>
              {l.lineType === "item" && l.quantity > 1 && (
                <p className="text-xs text-muted-foreground">
                  {l.quantity} × <Money paise={l.unitAmountPaise} />
                </p>
              )}
              {rate !== null && (
                <p className="text-xs text-muted-foreground">
                  at <Money paise={rate} />
                  /h{note ? ` · ${note}` : ""}
                </p>
              )}
            </div>
            {l.lineType === "free_minutes" ? (
              <span className="shrink-0 font-semibold text-primary">Free</span>
            ) : (
              <Money paise={l.amountPaise} className="shrink-0 font-semibold" />
            )}
          </li>
        );
      })}
    </ul>
  );
}
