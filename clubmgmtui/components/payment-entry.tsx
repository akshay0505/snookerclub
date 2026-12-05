"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { Banknote, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import type { PaymentInput } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Money } from "./money";
import { paiseToText, RupeeInput } from "./rupee-input";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export interface PaymentState {
  payments: PaymentInput[];
  /** total − paid. 0 when it balances. */
  remainingPaise: number;
  valid: boolean;
}

/** Cash and UPI amounts with split support. Reports the payments list and what is left to pay. */
export function PaymentEntry({
  totalPaise,
  onChange,
}: {
  totalPaise: number;
  onChange: (s: PaymentState) => void;
}) {
  const [cash, setCash] = useState("");
  const [upi, setUpi] = useState("");
  const [upiRef, setUpiRef] = useState("");

  const cashPaise = cash.trim() ? parseRupeesToPaise(cash) : 0;
  const upiPaise = upi.trim() ? parseRupeesToPaise(upi) : 0;
  const parsedOk = cashPaise !== null && upiPaise !== null;
  const remaining = totalPaise - (cashPaise ?? 0) - (upiPaise ?? 0);

  useEffect(() => {
    const payments: PaymentInput[] = [];
    if (cashPaise) payments.push({ method: "cash", amountPaise: cashPaise });
    if (upiPaise)
      payments.push({ method: "upi", amountPaise: upiPaise, reference: upiRef.trim() || null });
    onChange({ payments, remainingPaise: remaining, valid: parsedOk && remaining === 0 });
  }, [cashPaise, upiPaise, upiRef, remaining, parsedOk, onChange]);

  const all = (method: "cash" | "upi") => {
    const text = totalPaise ? paiseToText(totalPaise) : "";
    setCash(method === "cash" ? text : "");
    setUpi(method === "upi" ? text : "");
  };

  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" onClick={() => all("cash")} disabled={!totalPaise}>
          <Banknote /> All cash
        </Button>
        <Button type="button" variant="outline" onClick={() => all("upi")} disabled={!totalPaise}>
          <Smartphone /> All UPI
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="pay-cash">Cash</Label>
          <RupeeInput id="pay-cash" value={cash} onChange={(t) => setCash(t)} placeholder="0" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-upi">UPI</Label>
          <RupeeInput id="pay-upi" value={upi} onChange={(t) => setUpi(t)} placeholder="0" />
        </div>
      </div>
      {!!upiPaise && (
        <div className="grid gap-1.5">
          <Label htmlFor="pay-upi-ref">UPI reference (optional)</Label>
          <Input
            id="pay-upi-ref"
            value={upiRef}
            onChange={(e) => setUpiRef(e.target.value)}
            maxLength={60}
            autoComplete="off"
          />
        </div>
      )}
      <div
        className={cn(
          "flex items-center justify-between rounded-md px-3 py-2 text-sm font-semibold",
          remaining === 0 && parsedOk
            ? "bg-accent text-accent-foreground"
            : "bg-warning/10 text-warning",
        )}
        role="status"
      >
        <span>
          {!parsedOk
            ? "Check the amounts"
            : remaining === 0
              ? "Fully paid"
              : remaining > 0
                ? "Remaining"
                : "Too much entered"}
        </span>
        {parsedOk && remaining !== 0 && <Money paise={Math.abs(remaining)} />}
      </div>
    </div>
  );
}
