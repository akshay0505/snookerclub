import { formatPaise } from "@snooker/billing-engine";
import { cn } from "@/lib/utils";

export function Money({
  paise,
  className,
}: {
  paise: number | null | undefined;
  className?: string;
}) {
  return (
    <span className={cn("tabular-nums", className)}>
      {paise === null || paise === undefined ? "—" : formatPaise(paise)}
    </span>
  );
}

export { formatPaise };
