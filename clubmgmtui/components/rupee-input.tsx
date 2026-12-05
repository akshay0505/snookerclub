"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { Input } from "./ui/input";
import { cn } from "@/lib/utils";

/** Text box for rupee amounts. Keeps the typed text; the parent reads integer paise. */
export function RupeeInput({
  value,
  onChange,
  className,
  ...props
}: { value: string; onChange: (text: string, paise: number | null) => void } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange"
>) {
  const invalid = value.trim() !== "" && parseRupeesToPaise(value) === null;
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
        ₹
      </span>
      <Input
        inputMode="decimal"
        autoComplete="off"
        className={cn("pl-7 tabular-nums", className)}
        value={value}
        aria-invalid={invalid}
        onChange={(e) => onChange(e.target.value, parseRupeesToPaise(e.target.value))}
        {...props}
      />
    </div>
  );
}

/** Paise → editable rupee text ("375", "133.33"). */
export function paiseToText(paise: number) {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}
