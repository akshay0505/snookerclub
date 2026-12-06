"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { clockText, clubClock, lastOccurrence } from "@/lib/zoned";
import { errorText } from "@/lib/errors";
import { keys, useBoard } from "@/lib/queries";
import type { SessionDetail } from "@/lib/types";
import { CustomerPicker, type CustomerChoice } from "../customer-picker";
import { Money } from "../money";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";

type Result = { serverNow: string; session: SessionDetail };

/** A session change: on success, store the fresh session and refresh the board. */
function useSessionAction(sessionId: string, onDone: () => void, fn: () => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(keys.session(sessionId), data);
      qc.invalidateQueries({ queryKey: keys.board });
      onDone();
    },
  });
}

export function MoveDialog({ session, onClose }: { session: SessionDetail; onClose: () => void }) {
  const board = useBoard();
  const free = board.data?.tables.filter((t) => !t.session && t.id !== session.tableId) ?? [];
  const [target, setTarget] = useState<string | null>(null);
  const move = useSessionAction(session.id, onClose, () =>
    api<Result>(`/sessions/${session.id}/move`, {
      method: "POST",
      body: { tableId: target, version: session.version },
    }),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Move to another table"
        description="Time on this table stops now. The new table's rate applies from now."
      >
        <div className="grid gap-2">
          {!free.length && (
            <p className="text-sm text-muted-foreground">No free tables right now.</p>
          )}
          {free.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTarget(t.id)}
              className={`flex min-h-12 items-center justify-between rounded-md border px-3 text-left ${target === t.id ? "border-primary bg-accent" : "hover:bg-muted"}`}
            >
              <span className="font-semibold">{t.name}</span>
              <span className="text-sm text-muted-foreground">
                {t.tableTypeName}
                {t.ratePerHourPaise ? (
                  <>
                    {" "}
                    · <Money paise={t.ratePerHourPaise} />
                    /h
                  </>
                ) : null}
              </span>
            </button>
          ))}
          {move.error && <p className="text-sm text-destructive">{errorText(move.error)}</p>}
          <Button
            className="mt-2"
            disabled={!target}
            loading={move.isPending}
            onClick={() => move.mutate()}
          >
            Move here
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Carry a stopped game on at a free table: its time so far stays on the same bill. */
export function PlayAgainDialog({
  session,
  onClose,
}: {
  session: SessionDetail;
  onClose: () => void;
}) {
  const board = useBoard();
  const free = board.data?.tables.filter((t) => !t.session) ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const target = picked ?? (free.some((t) => t.id === session.tableId) ? session.tableId : null);
  const play = useSessionAction(session.id, onClose, () =>
    api<Result>(`/sessions/${session.id}/resume`, {
      method: "POST",
      body: { tableId: target, version: session.version },
    }),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Play again"
        description="Pick a free table. The time already played stays on this bill; the new table's rate runs from now."
      >
        <div className="grid gap-2">
          {board.isPending && <p className="text-sm text-muted-foreground">Loading tables…</p>}
          {board.data && !free.length && (
            <p className="text-sm text-muted-foreground">No free tables right now.</p>
          )}
          {free.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={target === t.id}
              onClick={() => setPicked(t.id)}
              className={`flex min-h-12 items-center justify-between rounded-md border px-3 text-left ${target === t.id ? "border-primary bg-accent" : "hover:bg-muted"}`}
            >
              <span className="font-semibold">
                {t.name}
                {t.id === session.tableId && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    played here before
                  </span>
                )}
              </span>
              <span className="text-sm text-muted-foreground">
                {t.tableTypeName}
                {t.ratePerHourPaise ? (
                  <>
                    {" "}
                    · <Money paise={t.ratePerHourPaise} />
                    /h
                  </>
                ) : null}
              </span>
            </button>
          ))}
          {play.error && <p className="text-sm text-destructive">{errorText(play.error)}</p>}
          <Button
            className="mt-2"
            size="lg"
            disabled={!target}
            loading={play.isPending}
            onClick={() => play.mutate()}
          >
            Start timer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function StartTimeDialog({
  session,
  now,
  onClose,
}: {
  session: SessionDetail;
  /** Server clock (ms), so "yesterday or today" is decided by the server's time. */
  now: number;
  onClose: () => void;
}) {
  const tz = useSettings().data?.timezone ?? "Asia/Kolkata";
  const [value, setValue] = useState(() => clubClock(Date.parse(session.startedAt), tz).time);
  const startAt = lastOccurrence(value, now, tz);
  const [reason, setReason] = useState("");
  const save = useSessionAction(session.id, onClose, () =>
    api<Result>(`/sessions/${session.id}/start-time`, {
      method: "PATCH",
      body: { startedAt: startAt.toISOString(), reason, version: session.version },
    }),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Correct the start time"
        description="The old and new times and your reason are recorded."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field
            label="Started at"
            htmlFor="start-at"
            hint={`${clockText(startAt.getTime(), tz)}, ${Math.max(0, Math.round((now - startAt.getTime()) / 60_000))} min ago`}
          >
            <Input
              id="start-at"
              type="time"
              value={value}
              onChange={(e) => e.target.value && setValue(e.target.value)}
              required
            />
          </Field>
          <Field label="Reason" htmlFor="start-reason">
            <Input
              id="start-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Forgot to start the timer"
              minLength={3}
              maxLength={300}
              required
            />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            loading={save.isPending}
            disabled={reason.trim().length < 3 || !value}
          >
            Save start time
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VoidDialog({
  session,
  onClose,
  onVoided,
}: {
  session: SessionDetail;
  onClose: () => void;
  onVoided: () => void;
}) {
  const [reason, setReason] = useState("");
  const voidIt = useSessionAction(
    session.id,
    () => {
      onClose();
      onVoided();
    },
    () =>
      api<Result>(`/sessions/${session.id}/void`, {
        method: "POST",
        body: { reason, version: session.version },
      }),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Void this session"
        description="Use only for a session that should never have existed. No bill is created."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            voidIt.mutate();
          }}
        >
          <Field label="Reason" htmlFor="void-reason">
            <Input
              id="void-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={3}
              maxLength={300}
              required
            />
          </Field>
          {voidIt.error && <p className="text-sm text-destructive">{errorText(voidIt.error)}</p>}
          <Button
            type="submit"
            variant="destructive"
            loading={voidIt.isPending}
            disabled={reason.trim().length < 3}
          >
            Void session
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Change who pays, e.g. "the loser pays" decided at the end. Membership minutes and credit follow. */
export function CustomerDialog({
  session,
  onClose,
}: {
  session: SessionDetail;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<CustomerChoice>({
    customerId: null,
    walkInName: "",
    label: "",
  });
  const save = useSessionAction(session.id, onClose, () =>
    api<Result>(`/sessions/${session.id}/customer`, {
      method: "PATCH",
      body: {
        customerId: choice.customerId,
        walkInName: choice.customerId ? null : choice.walkInName.trim() || null,
        version: session.version,
      },
    }),
  );
  const same =
    (choice.customerId && choice.customerId === session.customer?.id) ||
    (!choice.customerId && !session.customer && choice.walkInName.trim() === session.customerName);
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent
        title="Change who pays"
        description={`Now: ${session.customerName}. The bill, membership minutes and credit go to the new customer.`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Customer" htmlFor="customer">
            <CustomerPicker value={choice} onChange={setChoice} />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" size="lg" loading={save.isPending} disabled={!!same}>
            {choice.customerId || choice.walkInName.trim()
              ? `${choice.label || choice.walkInName.trim()} pays`
              : "Make it a walk-in"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
