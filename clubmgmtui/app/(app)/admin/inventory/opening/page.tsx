"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { inventoryKey } from "@/components/inventory/stock-dialogs";
import { RequireRole } from "@/components/require-role";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorCode, errorText } from "@/lib/errors";
import type { InventoryItem } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Type the counted units for each product. Only changed rows are sent. Products that already
 * have stock history need a confirmation and a reason (the API refuses otherwise).
 */
function OpeningScreen() {
  const qc = useQueryClient();
  const router = useRouter();
  const { data, isPending } = useQuery({
    queryKey: inventoryKey,
    queryFn: async () => (await api<{ items: InventoryItem[] }>("/inventory")).items,
  });
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [needsForce, setNeedsForce] = useState(false);
  const [reason, setReason] = useState("");
  const rows = (data ?? []).filter((p) => p.trackStock && p.isActive);
  const entered = rows.filter((p) => counts[p.id] !== undefined && counts[p.id] !== "");

  const save = useMutation({
    mutationFn: () =>
      api<{ updated: number }>("/stock/opening", {
        method: "POST",
        body: {
          counts: entered.map((p) => ({ productId: p.id, quantity: Number(counts[p.id]) })),
          ...(needsForce ? { force: true, reason: reason.trim() } : {}),
        },
      }),
    onSuccess: ({ updated }) => {
      qc.invalidateQueries({ queryKey: inventoryKey });
      toast.success(`Stock count saved for ${updated} ${updated === 1 ? "product" : "products"}`);
      router.push("/admin/inventory/");
    },
    onError: (err) => {
      if (errorCode(err) === "STOCK_ALREADY_SET") setNeedsForce(true);
    },
  });

  if (isPending) return <PageSpinner />;
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex items-center gap-2">
        <Link
          href="/admin/inventory/"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label="Back to inventory"
        >
          <ArrowLeft />
        </Link>
        <div>
          <h1 className="text-2xl font-bold">Stock count</h1>
          <p className="text-sm text-muted-foreground">
            Count the shelf and type what you find. Leave a row empty to skip it.
          </p>
        </div>
      </div>
      <Card className="divide-y">
        {rows.map((p) => {
          const typed = counts[p.id];
          const changed = typed !== undefined && typed !== "" && Number(typed) !== p.quantity;
          return (
            <div key={p.id} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">System now: {p.quantity}</p>
              </div>
              <div className="flex items-center gap-2">
                {changed && (
                  <span
                    className={cn(
                      "text-xs font-semibold tabular-nums",
                      Number(typed) > p.quantity ? "text-primary" : "text-destructive",
                    )}
                  >
                    {Number(typed) > p.quantity ? "+" : ""}
                    {Number(typed) - p.quantity}
                  </span>
                )}
                <Input
                  aria-label={`Counted ${p.name}`}
                  inputMode="numeric"
                  className="w-24 text-right"
                  placeholder={String(Math.max(0, p.quantity))}
                  value={typed ?? ""}
                  onChange={(e) =>
                    setCounts({ ...counts, [p.id]: e.target.value.replace(/\D/g, "") })
                  }
                />
              </div>
            </div>
          );
        })}
      </Card>
      {needsForce && (
        <Card className="grid gap-3 border-warning/50 p-4">
          <p className="text-sm">
            Some of these products already have stock history. Saving replaces their stock with your
            count.
          </p>
          <Field label="Reason" htmlFor="opening-reason">
            <Input
              id="opening-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Monthly recount"
              maxLength={300}
            />
          </Field>
        </Card>
      )}
      {save.error && errorCode(save.error) !== "STOCK_ALREADY_SET" && (
        <p className="text-sm text-destructive">{errorText(save.error)}</p>
      )}
      <Button
        size="lg"
        loading={save.isPending}
        disabled={!entered.length || (needsForce && reason.trim().length < 3)}
        onClick={() => save.mutate()}
      >
        {needsForce
          ? "Replace stock with these counts"
          : `Save ${entered.length} ${entered.length === 1 ? "count" : "counts"}`}
      </Button>
    </div>
  );
}

export default function OpeningPage() {
  return (
    <RequireRole roles={["admin"]}>
      <OpeningScreen />
    </RequireRole>
  );
}
