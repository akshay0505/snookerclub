"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { keys, useTableTypes } from "@/lib/queries";
import type { MembershipPlan } from "@/lib/types";
import { paiseToText, RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Select } from "../ui/select";
import { toast } from "../ui/toaster";

const whole = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : null);

/** Create or edit a recharge plan. Changes never touch minutes already given. */
export function PlanDialog({
  plan,
  onClose,
}: {
  plan: MembershipPlan | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: types } = useTableTypes();
  const [name, setName] = useState(plan?.name ?? "");
  const [amount, setAmount] = useState(plan ? paiseToText(plan.pricePaise) : "");
  const [minutes, setMinutes] = useState(plan ? String(plan.minutes) : "");
  const [typeId, setTypeId] = useState(plan?.tableTypeId ?? "");
  const [days, setDays] = useState(plan?.validityDays ? String(plan.validityDays) : "");
  const [order, setOrder] = useState(String(plan?.sortOrder ?? 0));

  const paise = parseRupeesToPaise(amount);
  const mins = whole(minutes);
  const validity = days.trim() ? whole(days) : null;
  const daysBad = !!days.trim() && (!validity || validity < 1);
  const ok = !!name.trim() && !!paise && !!mins && !daysBad && whole(order) !== null;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        pricePaise: paise,
        minutes: mins,
        tableTypeId: typeId || null,
        validityDays: validity,
        sortOrder: whole(order),
      };
      return plan
        ? api(`/membership-plans/${plan.id}`, { method: "PATCH", body })
        : api("/membership-plans", { method: "POST", body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.plans });
      toast.success(plan ? "Plan saved" : "Plan added");
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent
        title={plan ? `Edit ${plan.name}` : "New plan"}
        description="Customers who already bought this plan keep the terms they got."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="plan-name">
            <Input
              id="plan-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
            />
          </Field>
          <Field label="Price" htmlFor="plan-amount" hint="What the customer pays">
            <RupeeInput id="plan-amount" value={amount} onChange={(t) => setAmount(t)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Minutes to play" htmlFor="plan-minutes">
              <Input
                id="plan-minutes"
                inputMode="numeric"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                maxLength={6}
              />
            </Field>
            <Field
              label="Valid days"
              htmlFor="plan-days"
              hint={daysBad ? undefined : "Empty = never expire"}
              error={daysBad ? "Whole days, 1 or more" : undefined}
            >
              <Input
                id="plan-days"
                inputMode="numeric"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                maxLength={4}
              />
            </Field>
          </div>
          <Field label="Minutes are for" htmlFor="plan-type">
            <Select id="plan-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">Any table</option>
              {(types ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Order in the list" htmlFor="plan-order">
            <Input
              id="plan-order"
              inputMode="numeric"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              maxLength={5}
            />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" size="lg" loading={save.isPending} disabled={!ok || save.isPending}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
