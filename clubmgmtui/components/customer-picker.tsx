"use client";

import { useMutation } from "@tanstack/react-query";
import { Search, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useCustomerSearch } from "@/lib/queries";
import type { Customer } from "@/lib/types";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export interface CustomerChoice {
  customerId: string | null;
  walkInName: string;
  label: string;
}

/** Quick search for a saved customer, or just type a walk-in name. Can save a new customer with a phone. */
export function CustomerPicker({
  value,
  onChange,
}: {
  value: CustomerChoice;
  onChange: (c: CustomerChoice) => void;
}) {
  const [q, setQ] = useState(value.customerId ? "" : value.walkInName);
  const [phone, setPhone] = useState("");
  const [adding, setAdding] = useState(false);
  const { data: results } = useCustomerSearch(value.customerId ? "" : q);

  const create = useMutation({
    mutationFn: () =>
      api<{ customer: Customer }>("/customers", {
        method: "POST",
        body: { name: q.trim(), phone: phone.trim() || null },
      }),
    onSuccess: ({ customer }) => {
      onChange({ customerId: customer.id, walkInName: "", label: customer.name });
      setAdding(false);
      setPhone("");
    },
  });

  if (value.customerId) {
    return (
      <div className="flex items-center justify-between rounded-md border bg-accent/50 px-3 py-2">
        <span className="font-medium">{value.label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange({ customerId: null, walkInName: "", label: "" });
            setQ("");
          }}
          aria-label="Clear customer"
        >
          <X />
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="customer"
          className="pl-9"
          placeholder="Name or phone, or leave empty"
          value={q}
          autoComplete="off"
          onChange={(e) => {
            setQ(e.target.value);
            onChange({ customerId: null, walkInName: e.target.value, label: e.target.value });
          }}
        />
      </div>
      {!!results?.length && (
        <ul className="grid gap-1 rounded-md border bg-card p-1" aria-label="Matching customers">
          {results.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between rounded px-3 text-left text-sm hover:bg-muted"
                onClick={() => onChange({ customerId: c.id, walkInName: "", label: c.name })}
              >
                <span className="font-medium">{c.name}</span>
                <span className="text-muted-foreground">{c.phone ?? ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && !adding && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="justify-self-start px-0"
          onClick={() => setAdding(true)}
        >
          <UserPlus /> Save &quot;{q.trim()}&quot; as a customer
        </Button>
      )}
      {adding && (
        <div className="grid gap-2 rounded-md border p-3">
          <Label htmlFor="new-customer-phone">Phone (optional)</Label>
          <Input
            id="new-customer-phone"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="10-digit mobile"
          />
          {create.error && <p className="text-sm text-destructive">{errorText(create.error)}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              loading={create.isPending}
              onClick={() => create.mutate()}
            >
              Save customer
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
