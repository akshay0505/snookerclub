"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Money } from "@/components/money";
import { RupeeInput } from "@/components/rupee-input";
import { RequireRole } from "@/components/require-role";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { keys, useTableTypes } from "@/lib/queries";
import type { RoundingMode, TableType } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

const STEPS = [1, 5, 10, 15, 30];

function RoundingForm({ type }: { type: TableType }) {
  const qc = useQueryClient();
  const [step, setStep] = useState(type.roundingStepMinutes);
  const [mode, setMode] = useState<RoundingMode>(type.roundingMode);
  const [min, setMin] = useState(String(type.minChargeMinutes));
  const changed =
    step !== type.roundingStepMinutes ||
    mode !== type.roundingMode ||
    Number(min) !== type.minChargeMinutes;
  const save = useMutation({
    mutationFn: () =>
      api(`/table-types/${type.id}/settings`, {
        method: "PUT",
        body: { roundingStepMinutes: step, roundingMode: mode, minChargeMinutes: Number(min) },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.tableTypes });
      toast.success("Rounding saved");
    },
  });
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid grid-cols-3 gap-2">
        <Field label="Step" htmlFor={`step-${type.id}`}>
          <Select
            id={`step-${type.id}`}
            value={step}
            onChange={(e) => setStep(Number(e.target.value))}
          >
            {STEPS.map((s) => (
              <option key={s} value={s}>
                {s} min
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Mode" htmlFor={`mode-${type.id}`}>
          <Select
            id={`mode-${type.id}`}
            value={mode}
            onChange={(e) => setMode(e.target.value as RoundingMode)}
          >
            <option value="up">Up</option>
            <option value="nearest">Nearest</option>
          </Select>
        </Field>
        <Field label="Minimum" htmlFor={`min-${type.id}`}>
          <Input
            id={`min-${type.id}`}
            inputMode="numeric"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/\D/g, ""))}
          />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">
        Example: 61 minutes bills as{" "}
        {mode === "up" ? Math.ceil(61 / step) * step : Math.round(61 / step) * step} minutes
        {Number(min) ? `; anything under ${min} minutes bills ${min}` : ""}.
      </p>
      {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
      <Button
        type="submit"
        variant="outline"
        size="sm"
        className="justify-self-start"
        disabled={!changed || min === ""}
        loading={save.isPending}
      >
        Save rounding
      </Button>
    </form>
  );
}

function RateForm({ type }: { type: TableType }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [paise, setPaise] = useState<number | null>(null);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api(`/table-types/${type.id}/rates`, {
        method: "POST",
        body: {
          ratePerHourPaise: paise,
          ...(when === "later" && at ? { effectiveFrom: new Date(at).toISOString() } : {}),
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.tableTypes });
      qc.invalidateQueries({ queryKey: keys.board });
      setText("");
      setPaise(null);
      toast.success("Rate saved. Running sessions keep their old rate.");
    },
  });
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label="New rate per hour" htmlFor={`rate-${type.id}`}>
          <RupeeInput
            id={`rate-${type.id}`}
            value={text}
            onChange={(t, p) => (setText(t), setPaise(p))}
          />
        </Field>
        <Field label="Starts" htmlFor={`when-${type.id}`}>
          <Select
            id={`when-${type.id}`}
            value={when}
            onChange={(e) => setWhen(e.target.value as "now" | "later")}
          >
            <option value="now">Now</option>
            <option value="later">Later…</option>
          </Select>
        </Field>
      </div>
      {when === "later" && (
        <Field label="From" htmlFor={`at-${type.id}`}>
          <Input
            id={`at-${type.id}`}
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
        </Field>
      )}
      {add.error && <p className="text-sm text-destructive">{errorText(add.error)}</p>}
      <Button
        type="submit"
        size="sm"
        className="justify-self-start"
        disabled={!paise || (when === "later" && !at)}
        loading={add.isPending}
      >
        Set rate
      </Button>
    </form>
  );
}

function PricesScreen() {
  const { data, isPending, error } = useTableTypes();
  const { data: settings } = useSettings();
  return (
    <>
      <PageHeader
        title="Prices"
        text="Table rates and rounding. Changing a rate never changes closed bills or running sessions."
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.map((t) => (
            <Card key={t.id} className="grid gap-5 p-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-xl font-bold">{t.name}</h2>
                <p>
                  <Money paise={t.currentRatePaise} className="text-2xl font-bold" />
                  <span className="text-muted-foreground"> /hour</span>
                </p>
              </div>
              {t.nextRate && (
                <p className="rounded-md bg-accent px-3 py-2 text-sm text-accent-foreground">
                  Changes to <Money paise={t.nextRate.ratePerHourPaise} />
                  /h on {formatDateTime(t.nextRate.effectiveFrom, settings?.timezone)}
                </p>
              )}
              <RoundingForm
                key={`${t.roundingStepMinutes}-${t.roundingMode}-${t.minChargeMinutes}`}
                type={t}
              />
              <div className="border-t pt-4">
                <RateForm type={t} />
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-semibold">Rate history</summary>
                <ul className="mt-2 grid gap-1 text-sm">
                  {t.rateHistory.map((r) => (
                    <li key={r.id} className="flex justify-between text-muted-foreground">
                      <span>from {formatDateTime(r.effectiveFrom, settings?.timezone)}</span>
                      <Money paise={r.ratePerHourPaise} className="text-foreground" />
                    </li>
                  ))}
                </ul>
              </details>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

export default function PricesPage() {
  return (
    <RequireRole roles={["admin"]}>
      <PricesScreen />
    </RequireRole>
  );
}
