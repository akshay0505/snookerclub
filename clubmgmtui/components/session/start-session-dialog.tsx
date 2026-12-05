"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { keys } from "@/lib/queries";
import type { BoardTable, SessionDetail } from "@/lib/types";
import { CustomerPicker, type CustomerChoice } from "../customer-picker";
import { Money } from "../money";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Field } from "../ui/label";
import { Select } from "../ui/select";

const STARTED_AGO = [0, 5, 10, 15, 20, 30, 45, 60];

export function StartSessionDialog({
  table,
  serverNow,
  onClose,
}: {
  table: BoardTable;
  serverNow: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const [customer, setCustomer] = useState<CustomerChoice>({
    customerId: null,
    walkInName: "",
    label: "",
  });
  const [agoMinutes, setAgoMinutes] = useState(0);

  const start = useMutation({
    mutationFn: () =>
      api<{ session: SessionDetail }>("/sessions", {
        method: "POST",
        body: {
          tableId: table.id,
          customerId: customer.customerId,
          walkInName: customer.customerId ? null : customer.walkInName.trim() || null,
          ...(agoMinutes
            ? { startedAt: new Date(serverNow - agoMinutes * 60_000).toISOString() }
            : {}),
        },
      }),
    onSuccess: ({ session }) => {
      qc.invalidateQueries({ queryKey: keys.board });
      onClose();
      router.push(`/sessions/view/?id=${session.id}`);
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.board }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Start ${table.name}`}
        description={`${table.tableTypeName}${table.ratePerHourPaise ? ` · ₹${table.ratePerHourPaise / 100}/hour` : ""}`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <Field label="Customer" htmlFor="customer">
            <CustomerPicker value={customer} onChange={setCustomer} />
          </Field>
          <Field
            label="Started"
            htmlFor="started-ago"
            hint="Pick an earlier time if the game began before you tapped Start."
          >
            <Select
              id="started-ago"
              value={agoMinutes}
              onChange={(e) => setAgoMinutes(Number(e.target.value))}
            >
              {STARTED_AGO.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? "Now" : `${m} minutes ago`}
                </option>
              ))}
            </Select>
          </Field>
          {start.error && (
            <p className="text-sm text-destructive" role="alert">
              {errorText(start.error)}
            </p>
          )}
          {!table.ratePerHourPaise && (
            <p className="text-sm text-warning">No rate is set for this table type yet.</p>
          )}
          <Button type="submit" size="lg" loading={start.isPending}>
            Start timer
            {table.ratePerHourPaise ? (
              <>
                {" "}
                · <Money paise={table.ratePerHourPaise} />
                /h
              </>
            ) : null}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
