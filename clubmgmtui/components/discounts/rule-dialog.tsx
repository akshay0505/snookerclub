"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useTables, useTableTypes } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { paiseToText, RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Select } from "../ui/select";
import { Switch } from "../ui/switch";
import { toast } from "../ui/toaster";
import { DAY_SHORT, describeRule, type DiscountRuleView } from "./describe";

export const discountsKey = ["discounts"] as const;

/** Stored as 00:00 to 24:00 so the last minute before midnight counts too. */
export const ALL_DAY = { start: "00:00", end: "24:00" } as const;

const PRESETS: { label: string; days: number[] }[] = [
  { label: "Weekdays", days: [1, 2, 3, 4, 5] },
  { label: "Weekends", days: [0, 6] },
  { label: "Every day", days: [0, 1, 2, 3, 4, 5, 6] },
];

export function RuleDialog({
  rule,
  onClose,
}: {
  rule: DiscountRuleView | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: types } = useTableTypes();
  const { data: tables } = useTables();
  const [name, setName] = useState((rule?.name ?? "").toUpperCase());
  const [type, setType] = useState<DiscountRuleView["type"]>(rule?.type ?? "percent");
  const [percent, setPercent] = useState(
    rule?.percentBasisPoints ? String(rule.percentBasisPoints / 100) : "",
  );
  const [amount, setAmount] = useState(
    rule?.flatAmountPaise
      ? paiseToText(rule.flatAmountPaise)
      : rule?.overrideRatePerHourPaise
        ? paiseToText(rule.overrideRatePerHourPaise)
        : "",
  );
  const [scope, setScope] = useState<DiscountRuleView["scope"]>(rule?.scope ?? "all");
  const [tableTypeId, setTableTypeId] = useState(rule?.tableTypeId ?? "");
  const [tableId, setTableId] = useState(rule?.tableId ?? "");
  const [days, setDays] = useState<number[]>(rule?.daysOfWeek ?? [1, 2, 3, 4, 5]);
  // New rules start as "all day"; "Set hours" opens the time pickers.
  const [startTime, setStartTime] = useState(rule?.startTime ?? ALL_DAY.start);
  const [endTime, setEndTime] = useState(rule?.endTime ?? ALL_DAY.end);
  const allDay = startTime === ALL_DAY.start && endTime === ALL_DAY.end;
  const [lastHours, setLastHours] = useState(() =>
    allDay ? { start: "11:00", end: "15:00" } : { start: startTime, end: endTime },
  );
  const [validFrom, setValidFrom] = useState(rule?.validFrom ?? "");
  const [validTo, setValidTo] = useState(rule?.validTo ?? "");
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);

  const pct = Number(percent);
  const percentBasisPoints = /^\d{1,3}(\.\d{1,2})?$/.test(percent.trim())
    ? Math.round(pct * 100)
    : null;
  const amountPaise = parseRupeesToPaise(amount);
  const effectiveTypeId = scope === "table_type" ? tableTypeId || types?.[0]?.id || "" : null;
  const effectiveTableId = scope === "table" ? tableId || tables?.[0]?.id || "" : null;

  const draft: DiscountRuleView = {
    id: rule?.id ?? "new",
    name,
    type,
    percentBasisPoints: type === "percent" ? percentBasisPoints : null,
    flatAmountPaise: type === "flat" ? amountPaise : null,
    overrideRatePerHourPaise: type === "rate_override" ? amountPaise : null,
    scope,
    tableTypeId: effectiveTypeId,
    tableId: effectiveTableId,
    daysOfWeek: days,
    startTime,
    endTime,
    validFrom: validFrom || null,
    validTo: validTo || null,
    isActive,
  };
  const names = {
    types: new Map((types ?? []).map((t) => [t.id, t.name])),
    tables: new Map((tables ?? []).map((t) => [t.id, t.name])),
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: draft.name,
        type: draft.type,
        percentBasisPoints: draft.percentBasisPoints,
        flatAmountPaise: draft.flatAmountPaise,
        overrideRatePerHourPaise: draft.overrideRatePerHourPaise,
        scope: draft.scope,
        tableTypeId: draft.tableTypeId,
        tableId: draft.tableId,
        daysOfWeek: draft.daysOfWeek,
        startTime: draft.startTime,
        endTime: draft.endTime,
        validFrom: draft.validFrom,
        validTo: draft.validTo,
        isActive: draft.isActive,
      };
      return rule
        ? api<{ warnings: string[] }>(`/discounts/${rule.id}`, { method: "PATCH", body })
        : api<{ warnings: string[] }>("/discounts", { method: "POST", body });
    },
    onSuccess: ({ warnings }) => {
      qc.invalidateQueries({ queryKey: discountsKey });
      qc.invalidateQueries({ queryKey: ["board"] });
      toast.success("Saved");
      for (const w of warnings ?? []) toast.warning(w, { duration: 8000 });
      onClose();
    },
  });

  const valueOk =
    type === "percent"
      ? percentBasisPoints !== null && percentBasisPoints >= 100 && percentBasisPoints <= 10_000
      : !!amountPaise;
  const toggleDay = (d: number) =>
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={rule ? `Edit ${rule.name}` : "New discount"} className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <p
            className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
            role="status"
            aria-label="Rule summary"
          >
            {describeRule(draft, names)}
          </p>
          <Field label="Name" htmlFor="d-name" hint="Shown on the bill and the board">
            <Input
              id="d-name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              maxLength={60}
              autoCapitalize="characters"
              className="uppercase"
              placeholder="HAPPY HOUR"
              required
            />
          </Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Discount" htmlFor="d-type">
              <Select
                id="d-type"
                value={type}
                onChange={(e) => setType(e.target.value as DiscountRuleView["type"])}
              >
                <option value="percent">Percent off</option>
                <option value="flat">Amount off (once)</option>
                <option value="rate_override">Special hourly rate</option>
              </Select>
            </Field>
            {type === "percent" ? (
              <Field label="Percent" htmlFor="d-pct">
                <Input
                  id="d-pct"
                  inputMode="decimal"
                  value={percent}
                  onChange={(e) => setPercent(e.target.value)}
                  placeholder="20"
                />
              </Field>
            ) : (
              <Field label={type === "flat" ? "Amount off" : "Rate per hour"} htmlFor="d-amount">
                <RupeeInput id="d-amount" value={amount} onChange={(t) => setAmount(t)} />
              </Field>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Applies to" htmlFor="d-scope">
              <Select
                id="d-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value as DiscountRuleView["scope"])}
              >
                <option value="all">All tables</option>
                <option value="table_type">One table type</option>
                <option value="table">One table</option>
              </Select>
            </Field>
            {scope === "table_type" && (
              <Field label="Table type" htmlFor="d-tt">
                <Select
                  id="d-tt"
                  value={effectiveTypeId ?? ""}
                  onChange={(e) => setTableTypeId(e.target.value)}
                >
                  {types?.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {scope === "table" && (
              <Field label="Table" htmlFor="d-table">
                <Select
                  id="d-table"
                  value={effectiveTableId ?? ""}
                  onChange={(e) => setTableId(e.target.value)}
                >
                  {tables?.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Days</legend>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days.includes(d)}
                  onClick={() => toggleDay(d)}
                  className={cn(
                    "min-h-10 min-w-12 rounded-md border px-2 text-sm font-medium",
                    days.includes(d)
                      ? "border-primary bg-primary text-primary-foreground"
                      : "hover:bg-muted",
                  )}
                >
                  {DAY_SHORT[d]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setDays(p.days)}
                  className="rounded-full border px-3 py-1 text-xs hover:bg-muted"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Hours</legend>
            <div
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
              role="radiogroup"
              aria-label="Hours"
            >
              {(
                [
                  ["all", "All day"],
                  ["set", "Set hours"],
                ] as const
              ).map(([key, label]) => {
                const on = key === "all" ? allDay : !allDay;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      if (key === "all" && !allDay) {
                        setLastHours({ start: startTime, end: endTime });
                        setStartTime(ALL_DAY.start);
                        setEndTime(ALL_DAY.end);
                      } else if (key === "set" && allDay) {
                        setStartTime(lastHours.start);
                        setEndTime(lastHours.end);
                      }
                    }}
                    className={cn(
                      "min-h-10 rounded-md text-sm font-semibold transition-colors",
                      on
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {!allDay && (
              <div className="grid grid-cols-2 items-start gap-2">
                <Field label="Starts at" htmlFor="d-start">
                  <Input
                    id="d-start"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Ends at" htmlFor="d-end">
                  <Input
                    id="d-end"
                    type="time"
                    value={endTime === ALL_DAY.end ? "00:00" : endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    required
                  />
                </Field>
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              {allDay
                ? "Every minute of the chosen days, midnight to midnight."
                : endTime < startTime
                  ? `Runs overnight: from ${startTime} until ${endTime} the next morning. It counts as the day it starts on.`
                  : `Club time, ${startTime} to ${endTime}.`}
            </p>
          </fieldset>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Valid from (optional)" htmlFor="d-vf">
              <Input
                id="d-vf"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
            <Field label="Valid to (optional)" htmlFor="d-vt">
              <Input
                id="d-vt"
                type="date"
                value={validTo}
                onChange={(e) => setValidTo(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex min-h-11 items-center justify-between rounded-md border px-3 text-sm font-medium">
            <span id="d-active-label">Active</span>
            <Switch
              checked={isActive}
              onCheckedChange={setIsActive}
              aria-labelledby="d-active-label"
            />
          </div>

          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            loading={save.isPending}
            disabled={!name.trim() || !valueOk || !days.length || startTime === endTime}
          >
            Save discount
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
