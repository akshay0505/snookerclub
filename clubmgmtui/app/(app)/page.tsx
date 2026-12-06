"use client";

import { computeBill } from "@snooker/billing-engine";
import Link from "next/link";
import { Pause, Play, Plus, RotateCcw, Tag, Ticket } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { CreditSummaryCard } from "@/components/customers/credit-summary-card";
import { LowStockBanner } from "@/components/inventory/low-stock-banner";
import { Money } from "@/components/money";
import { StartSessionDialog } from "@/components/session/start-session-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageSpinner } from "@/components/ui/spinner";
import { errorText } from "@/lib/errors";
import { useBoard, useReopened } from "@/lib/queries";
import { formatDuration, playedSeconds, useServerNow } from "@/lib/server-time";
import type { BoardTable } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Live table charge from the shared engine, using the server-synced clock. */
function liveCharge(session: NonNullable<BoardTable["session"]>, now: number) {
  try {
    return computeBill({
      now: new Date(now),
      segments: session.segments,
      rounding: session.rounding,
      items: [],
    }).tableChargePaise;
  } catch {
    return session.tableChargePaise;
  }
}

function TableCard({
  table,
  now,
  onStart,
}: {
  table: BoardTable;
  now: number;
  onStart: () => void;
}) {
  const s = table.session;
  if (!s) {
    return (
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold">{table.name}</h2>
            <p className="text-sm text-muted-foreground">
              {table.tableTypeName}
              {table.ratePerHourPaise ? (
                <>
                  {" "}
                  · <Money paise={table.ratePerHourPaise} />
                  /h
                </>
              ) : null}
            </p>
          </div>
          <Badge variant="muted">Free</Badge>
        </div>
        <OfferTags names={table.offerNames} />
        <Button size="lg" className="mt-auto" onClick={onStart} aria-label={`Start ${table.name}`}>
          <Play /> Start
        </Button>
      </Card>
    );
  }
  const paused = s.status === "paused";
  const seconds = playedSeconds(s.segments, now);
  const charge = paused ? s.tableChargePaise : liveCharge(s, now);
  const member = s.membershipMinutes > 0;
  return (
    <Link href={`/sessions/view/?id=${s.id}`} className="group">
      <Card
        className={cn(
          "flex h-full flex-col gap-3 border-2 p-4 transition-colors group-hover:bg-muted/50",
          paused ? "border-warning/60" : "border-primary/60",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold">{table.name}</h2>
            <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              <span className="truncate">{s.customerName}</span>
              {member && (
                <Badge
                  className="shrink-0 px-1.5 py-0 text-[10px]"
                  aria-label={`Membership: ${s.membershipMinutes} min left`}
                >
                  <Ticket className="mr-0.5 size-3" aria-hidden /> {s.membershipMinutes} min
                </Badge>
              )}
            </p>
          </div>
          {paused ? (
            <Badge variant="warning">
              <Pause className="mr-1 size-3" /> Paused
            </Badge>
          ) : (
            <Badge>Playing</Badge>
          )}
        </div>
        <OfferTags names={table.offerNames} />
        <p
          className={cn(
            "font-mono text-4xl font-bold tabular-nums",
            paused && "text-muted-foreground",
          )}
          aria-label="Time played"
        >
          {formatDuration(seconds)}
        </p>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-muted-foreground">Table</dt>
            <dd className="font-semibold">
              <Money paise={charge} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Items ({s.itemCount})</dt>
            <dd className="font-semibold">
              <Money paise={s.itemsTotalPaise} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-bold">
              <Money paise={charge + s.discountPaise + s.itemsTotalPaise} />
            </dd>
          </div>
        </dl>
        {s.discountPaise < 0 && (
          <p className="-mt-1 text-xs font-medium text-primary">
            Offer applied: <Money paise={s.discountPaise} />
          </p>
        )}
      </Card>
    </Link>
  );
}

function OfferTags({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <div className="flex flex-wrap gap-1" aria-label="Offers running now">
      {names.map((n) => (
        <Badge key={n} className="gap-1">
          <Tag className="size-3" aria-hidden /> {n}
        </Badge>
      ))}
    </div>
  );
}

export default function BoardPage() {
  const { data, isPending, error } = useBoard();
  const reopened = useReopened();
  const now = useServerNow(data?.serverNow);
  const [starting, setStarting] = useState<BoardTable | null>(null);

  return (
    <>
      <PageHeader
        title="Tables"
        action={
          <Link href="/counter-sale/" className={buttonVariants({ variant: "outline" })}>
            <Plus /> Counter sale
          </Link>
        }
      />
      <LowStockBanner />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.tables.map((t) => (
            <TableCard key={t.id} table={t} now={now} onStart={() => setStarting(t)} />
          ))}
        </div>
      )}

      <div className="mt-6 max-w-md">
        <CreditSummaryCard compact />
      </div>

      {!!reopened.data?.items.length && (
        <section className="mt-8" aria-label="Reopened bills">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <RotateCcw className="size-4" /> Reopened for correction
          </h2>
          <ul className="grid gap-2">
            {reopened.data.items.map((s) => (
              <li key={s.id}>
                <Link href={`/sessions/view/?id=${s.id}`}>
                  <Card className="flex items-center justify-between p-4 hover:bg-muted/50">
                    <span>
                      <span className="font-semibold">{s.tableName}</span> · {s.customerName}
                    </span>
                    <Money paise={s.estimate?.totalPaise} className="font-semibold" />
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {starting && (
        <StartSessionDialog table={starting} serverNow={now} onClose={() => setStarting(null)} />
      )}
    </>
  );
}
