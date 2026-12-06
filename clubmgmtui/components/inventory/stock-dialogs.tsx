"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import type { InventoryItem } from "@/lib/types";
import { formatPaise } from "../money";
import { RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { toast } from "../ui/toaster";

export const inventoryKey = ["inventory"] as const;

/** YYYY-MM-DD in the browser's zone (the API defaults to the club's business date anyway). */
const localToday = () => new Date().toLocaleDateString("en-CA");

export function PurchaseDialog({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [boxes, setBoxes] = useState("1");
  const [costText, setCostText] = useState(
    item.lastPurchase ? String(item.lastPurchase.costPerBoxPaise / 100) : "",
  );
  const [costPaise, setCostPaise] = useState<number | null>(
    item.lastPurchase?.costPerBoxPaise ?? null,
  );
  const [date, setDate] = useState(localToday());
  const [note, setNote] = useState("");
  const n = Number(boxes) || 0;
  const units = n * item.unitsPerBox;
  const body = {
    productId: item.id,
    boxes: n,
    costPerBoxPaise: costPaise,
    purchasedOn: date,
    note: note.trim() || null,
  };
  const idem = useIdempotencyKey(body);

  const save = useMutation({
    mutationFn: () =>
      api<{ quantity: number }>("/stock/purchases", {
        method: "POST",
        body,
        idempotencyKey: idem.key,
      }),
    onSuccess: ({ quantity }) => {
      qc.invalidateQueries({ queryKey: inventoryKey });
      toast.success(`${item.name}: ${units} added, ${quantity} in stock now`);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Purchase · ${item.name}`}
        description={`Bought in boxes of ${item.unitsPerBox} ${item.unitLabel}. Change the box size on the Products screen.`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Field label="Boxes" htmlFor="pur-boxes">
              <Input
                id="pur-boxes"
                inputMode="numeric"
                value={boxes}
                onChange={(e) => setBoxes(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            <Field label="Cost per box" htmlFor="pur-cost">
              <RupeeInput
                id="pur-cost"
                value={costText}
                onChange={(t, p) => (setCostText(t), setCostPaise(p))}
              />
            </Field>
          </div>
          <p
            className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
            role="status"
          >
            {n} {n === 1 ? "box" : "boxes"} × {item.unitsPerBox} = <strong>{units} units</strong>
            {costPaise !== null && item.unitsPerBox > 0 && (
              <> · {formatPaise(Math.round(costPaise / item.unitsPerBox))} per unit</>
            )}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Date" htmlFor="pur-date">
              <Input
                id="pur-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="Note (optional)" htmlFor="pur-note">
              <Input
                id="pur-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
                placeholder="Supplier, bill no."
              />
            </Field>
          </div>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            loading={save.isPending}
            disabled={!n || costPaise === null || !date}
          >
            Add {units} units
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const REASONS = ["Damaged", "Theft or missing", "Count correction", "Free sample", "Expired"];

export function AdjustDialog({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [sign, setSign] = useState<"-" | "+">("-");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const n = Number(qty) || 0;
  const delta = sign === "-" ? -n : n;

  const save = useMutation({
    mutationFn: () =>
      api<{ quantity: number }>("/stock/adjustments", {
        method: "POST",
        body: { productId: item.id, quantityDelta: delta, reason: reason.trim() },
      }),
    onSuccess: ({ quantity }) => {
      qc.invalidateQueries({ queryKey: inventoryKey });
      toast.success(`${item.name}: ${quantity} in stock now`);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Adjust · ${item.name}`}
        description={`${item.quantity} in stock now. Every adjustment is recorded with your name and reason.`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
            {(["-", "+"] as const).map((s) => (
              <Button
                key={s}
                type="button"
                variant={sign === s ? "default" : "outline"}
                role="radio"
                aria-checked={sign === s}
                onClick={() => setSign(s)}
              >
                {s === "-" ? "Remove stock" : "Add stock"}
              </Button>
            ))}
          </div>
          <Field label="Units" htmlFor="adj-qty">
            <Input
              id="adj-qty"
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
          <Field label="Reason" htmlFor="adj-reason">
            <Input
              id="adj-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className="rounded-full border px-3 py-1 text-sm hover:bg-muted"
              >
                {r}
              </button>
            ))}
          </div>
          {!!n && (
            <p className="text-sm text-muted-foreground" role="status">
              {item.quantity} → <strong className="text-foreground">{item.quantity + delta}</strong>
            </p>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" loading={save.isPending} disabled={!n || reason.trim().length < 3}>
            Save adjustment
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
