"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { keys, useTables, useTableTypes } from "@/lib/queries";
import type { SnookerTable } from "@/lib/types";

function TableDialog({ table, onClose }: { table: SnookerTable | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: types } = useTableTypes();
  const [name, setName] = useState(table?.name ?? "");
  const [typeId, setTypeId] = useState(table?.tableTypeId ?? "");
  const [active, setActive] = useState(table?.isActive ?? true);
  const [order, setOrder] = useState(String(table?.sortOrder ?? ""));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        tableTypeId: typeId || types?.[0]?.id,
        ...(order ? { sortOrder: Number(order) } : {}),
      };
      return table
        ? api(`/tables/${table.id}`, { method: "PATCH", body: { ...body, isActive: active } })
        : api("/tables", { method: "POST", body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tables"] });
      qc.invalidateQueries({ queryKey: keys.board });
      toast.success("Saved");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={table ? `Edit ${table.name}` : "Add table"}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="t-name">
            <Input
              id="t-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              required
            />
          </Field>
          <Field
            label="Type"
            htmlFor="t-type"
            hint="Running sessions keep the rate they started with."
          >
            <Select
              id="t-type"
              value={typeId || types?.[0]?.id || ""}
              onChange={(e) => setTypeId(e.target.value)}
            >
              {types?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Order on the board" htmlFor="t-order">
            <Input
              id="t-order"
              inputMode="numeric"
              value={order}
              onChange={(e) => setOrder(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
          {table && (
            <label className="flex min-h-11 items-center justify-between rounded-md border px-3 text-sm font-medium">
              In use
              <input
                type="checkbox"
                className="size-5 accent-[var(--primary)]"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
            </label>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TablesScreen() {
  const { data, isPending, error } = useTables(true);
  const [editing, setEditing] = useState<SnookerTable | "new" | null>(null);
  return (
    <>
      <PageHeader
        title="Tables setup"
        action={
          <Button onClick={() => setEditing("new")}>
            <Plus /> Add table
          </Button>
        }
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.map((t) => (
            <li key={t.id}>
              <Card
                className={`flex items-center justify-between p-4 ${t.isActive ? "" : "opacity-60"}`}
              >
                <div>
                  <p className="font-semibold">{t.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {t.tableTypeName} · position {t.sortOrder}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!t.isActive && <Badge variant="muted">Not in use</Badge>}
                  <Button variant="outline" size="sm" onClick={() => setEditing(t)}>
                    <Pencil /> Edit
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <TableDialog table={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

export default function TablesPage() {
  return (
    <RequireRole roles={["admin"]}>
      <TablesScreen />
    </RequireRole>
  );
}
