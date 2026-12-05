"use client";

import { formatPaise, parseRupeesToPaise } from "@snooker/billing-engine";
import { Banknote, NotebookPen, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import type { CreditInfo, PaymentInput } from "@/lib/types";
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

/** How much more this customer may take on credit; null = no limit. */
export function creditRoom(c: CreditInfo) {
  return c.limitPaise === null ? null : Math.max(0, c.limitPaise - c.duePaise);
}

/**
 * Cash, UPI and (only when a saved customer is attached) credit, with split support.
 * Reports the payments list and what is left to pay.
 */
export function PaymentEntry({
  totalPaise,
  onChange,
  credit,
}: {
  totalPaise: number;
  onChange: (s: PaymentState) => void;
  /** Pass the customer's credit position to offer "pay later". */
  credit?: CreditInfo | null;
}) {
  const [cash, setCash] = useState("");
  const [upi, setUpi] = useState("");
  const [upiRef, setUpiRef] = useState("");
  const [onCredit, setOnCredit] = useState("");

  const cashPaise = cash.trim() ? parseRupeesToPaise(cash) : 0;
  const upiPaise = upi.trim() ? parseRupeesToPaise(upi) : 0;
  const creditPaise = credit && onCredit.trim() ? parseRupeesToPaise(onCredit) : 0;
  const parsedOk = cashPaise !== null && upiPaise !== null && creditPaise !== null;
  const room = credit ? creditRoom(credit) : null;
  const overLimit = !!credit && room !== null && (creditPaise ?? 0) > room;
  const remaining = totalPaise - (cashPaise ?? 0) - (upiPaise ?? 0) - (creditPaise ?? 0);

  useEffect(() => {
    const payments: PaymentInput[] = [];
    if (cashPaise) payments.push({ method: "cash", amountPaise: cashPaise });
    if (upiPaise)
      payments.push({ method: "upi", amountPaise: upiPaise, reference: upiRef.trim() || null });
    if (creditPaise) payments.push({ method: "credit", amountPaise: creditPaise });
    onChange({
      payments,
      remainingPaise: remaining,
      valid: parsedOk && remaining === 0 && !overLimit,
    });
  }, [cashPaise, upiPaise, creditPaise, upiRef, remaining, parsedOk, overLimit, onChange]);

  const all = (method: "cash" | "upi" | "credit") => {
    const text = totalPaise > 0 ? paiseToText(totalPaise) : "";
    setCash(method === "cash" ? text : "");
    setUpi(method === "upi" ? text : "");
    setOnCredit(method === "credit" ? text : "");
  };

  return (
    <div className="grid gap-3">
      <div className={cn("grid gap-2", credit ? "grid-cols-3" : "grid-cols-2")}>
        <Button type="button" variant="outline" onClick={() => all("cash")} disabled={!totalPaise}>
          <Banknote /> All cash
        </Button>
        <Button type="button" variant="outline" onClick={() => all("upi")} disabled={!totalPaise}>
          <Smartphone /> All UPI
        </Button>
        {credit && (
          <Button
            type="button"
            variant="outline"
            onClick={() => all("credit")}
            disabled={!totalPaise}
          >
            <NotebookPen /> All credit
          </Button>
        )}
      </div>
      <div className={cn("grid gap-2", credit ? "grid-cols-3" : "grid-cols-2")}>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-cash">Cash</Label>
          <RupeeInput id="pay-cash" value={cash} onChange={(t) => setCash(t)} placeholder="0" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-upi">UPI</Label>
          <RupeeInput id="pay-upi" value={upi} onChange={(t) => setUpi(t)} placeholder="0" />
        </div>
        {credit && (
          <div className="grid gap-1.5">
            <Label htmlFor="pay-credit">Credit</Label>
            <RupeeInput
              id="pay-credit"
              value={onCredit}
              onChange={(t) => setOnCredit(t)}
              placeholder="0"
              aria-invalid={overLimit}
            />
          </div>
        )}
      </div>
      {credit && (
        <p
          className={cn(
            "text-xs",
            overLimit ? "font-semibold text-destructive" : "text-muted-foreground",
          )}
          role="note"
        >
          {credit.customerName} owes {formatPaise(credit.duePaise)}
          {room === null ? " · no credit limit" : ` · can take ${formatPaise(room)} more on credit`}
          {overLimit && ". Reduce the credit amount or take the rest in cash or UPI"}
        </p>
      )}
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
