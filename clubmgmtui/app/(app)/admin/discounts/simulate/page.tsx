"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { BillLines } from "@/components/bill-lines";
import type { DiscountRuleView } from "@/components/discounts/describe";
import { discountsKey } from "@/components/discounts/rule-dialog";
import { Money } from "@/components/money";
import { RequireRole } from "@/components/require-role";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { useTables } from "@/lib/queries";
import type { BillEstimate } from "@/lib/types";
import { todayIn, zonedToUtc } from "@/lib/zoned";

type Result = { timeZone: string; without: BillEstimate; with: BillEstimate };

function SimulatorScreen() {
  const { data: settings } = useSettings();
  const tz = settings?.timezone ?? "Asia/Kolkata";
  const { data: tables } = useTables();
  const { data: rules } = useQuery({
    queryKey: discountsKey,
    queryFn: async () => (await api<{ items: DiscountRuleView[] }>("/discounts")).items,
  });
  const [tableId, setTableId] = useState("");
  const [date, setDate] = useState(() => todayIn(tz));
  const [start, setStart] = useState("11:30");
  const [end, setEnd] = useState("13:00");
  const [pauseFrom, setPauseFrom] = useState("");
  const [pauseTo, setPauseTo] = useState("");
  const [include, setInclude] = useState<string[]>([]);
  const offRules = (rules ?? []).filter((r) => !r.isActive);

  /** A time earlier than the start is taken to be on the next day. */
  const at = (time: string) => {
    const t = zonedToUtc(date, time, tz);
    return time < start ? new Date(t.getTime() + 86_400_000) : t;
  };

  const run = useMutation({
    mutationFn: () =>
      api<Result>("/discounts/simulate", {
        method: "POST",
        body: {
          tableId: tableId || tables?.[0]?.id,
          startedAt: at(start).toISOString(),
          endedAt: at(end).toISOString(),
          pauses:
            pauseFrom && pauseTo
              ? [{ from: at(pauseFrom).toISOString(), to: at(pauseTo).toISOString() }]
              : [],
          includeRuleIds: include,
        },
      }),
  });

  const r = run.data;
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      <div className="flex items-center gap-2">
        <Link
          href="/admin/discounts/"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label="Back to discounts"
        >
          <ArrowLeft />
        </Link>
        <div>
          <h1 className="text-2xl font-bold">Simulator</h1>
          <p className="text-sm text-muted-foreground">
            Bill a made-up session with today&apos;s rates, with and without offers. Times are club
            time ({tz}).
          </p>
        </div>
      </div>
      <Card className="grid gap-3 p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label="Table" htmlFor="sim-table">
            <Select
              id="sim-table"
              value={tableId || tables?.[0]?.id || ""}
              onChange={(e) => setTableId(e.target.value)}
            >
              {tables?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.tableTypeName})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date" htmlFor="sim-date">
            <Input
              id="sim-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label="Start" htmlFor="sim-start">
            <Input
              id="sim-start"
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label="End" htmlFor="sim-end">
            <Input id="sim-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
          <Field label="Pause from (optional)" htmlFor="sim-pf">
            <Input
              id="sim-pf"
              type="time"
              value={pauseFrom}
              onChange={(e) => setPauseFrom(e.target.value)}
            />
          </Field>
          <Field label="Pause to" htmlFor="sim-pt">
            <Input
              id="sim-pt"
              type="time"
              value={pauseTo}
              onChange={(e) => setPauseTo(e.target.value)}
            />
          </Field>
        </div>
        {!!offRules.length && (
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Also try these switched-off offers</legend>
            {offRules.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={include.includes(o.id)}
                  onChange={(e) =>
                    setInclude((cur) =>
                      e.target.checked ? [...cur, o.id] : cur.filter((x) => x !== o.id),
                    )
                  }
                />
                {o.name}
              </label>
            ))}
          </fieldset>
        )}
        {run.error && <p className="text-sm text-destructive">{errorText(run.error)}</p>}
        <Button className="justify-self-start" loading={run.isPending} onClick={() => run.mutate()}>
          Simulate
        </Button>
      </Card>
      {r && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["Without offers", r.without],
              ["With offers", r.with],
            ] as const
          ).map(([title, b]) => (
            <Card key={title} className="grid gap-3 p-4" aria-label={title} role="region">
              <h2 className="font-semibold">{title}</h2>
              <BillLines lines={b.lines} />
              <p className="flex items-baseline justify-between border-t pt-2">
                <span className="font-semibold">Total</span>
                <Money paise={b.totalPaise} className="text-xl font-bold" />
              </p>
            </Card>
          ))}
          <p className="text-sm font-medium sm:col-span-2" role="status">
            {r.with.discountPaise ? (
              <>
                Saving <Money paise={-r.with.discountPaise} /> with{" "}
                {r.with.lines.find((l) => l.lineType === "discount")?.description}
              </>
            ) : (
              "No offer applies to this session."
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export default function SimulatorPage() {
  return (
    <RequireRole roles={["admin"]}>
      <SimulatorScreen />
    </RequireRole>
  );
}
