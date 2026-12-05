"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { errorCode, errorText } from "@/lib/errors";
import type { Customer } from "@/lib/types";
import { Button, buttonVariants } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { toast } from "../ui/toaster";

type Match = { id: string; name: string; phone: string | null; isActive: boolean };

/** Add a customer from the Customers page, then open their page. Warns about likely duplicates. */
export function NewCustomerDialog({
  initialName = "",
  onClose,
}: {
  initialName?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");

  const create = useMutation({
    mutationFn: (ignoreDuplicates: boolean) =>
      api<{ customer: Customer }>("/customers", {
        method: "POST",
        body: {
          name: name.trim(),
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          ignoreDuplicates,
        },
      }),
    onSuccess: ({ customer }) => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      toast.success(`${customer.name} added`);
      onClose();
      router.push(`/customers/view/?id=${customer.id}`);
    },
  });

  const code = errorCode(create.error);
  const duplicate = code === "POSSIBLE_DUPLICATE";
  const matches =
    create.error instanceof ApiError && Array.isArray(create.error.details.matches)
      ? (create.error.details.matches as Match[])
      : [];
  // Editing the name or phone clears the warning, so the next save checks again.
  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    if (create.error) create.reset();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent title="New customer">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(duplicate);
          }}
        >
          <Field label="Name" htmlFor="new-name">
            <Input
              id="new-name"
              value={name}
              onChange={(e) => edit(setName)(e.target.value)}
              maxLength={80}
              autoFocus
              required
            />
          </Field>
          <Field label="Phone (optional)" htmlFor="new-phone">
            <Input
              id="new-phone"
              inputMode="tel"
              value={phone}
              onChange={(e) => edit(setPhone)(e.target.value)}
              placeholder="10-digit mobile"
              maxLength={20}
            />
          </Field>
          <Field label="Notes (optional)" htmlFor="new-notes">
            <Input
              id="new-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
            />
          </Field>
          {create.error && (
            <p className="text-sm text-destructive" role="alert">
              {errorText(create.error)}
            </p>
          )}
          {matches.length > 0 && (
            <ul className="grid gap-1" aria-label="Possible duplicates">
              {matches.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/customers/view/?id=${c.id}`}
                    onClick={onClose}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                      className: "w-full justify-between",
                    })}
                  >
                    <span>Open {c.name}</span>
                    <span className="text-muted-foreground">{c.phone ?? ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Button
            type="submit"
            size="lg"
            loading={create.isPending}
            disabled={!name.trim() || code === "PHONE_TAKEN"}
          >
            {duplicate ? "Create a new one anyway" : "Save customer"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
