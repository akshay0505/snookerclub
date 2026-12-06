"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ClipboardCheck, History, PackagePlus, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { AdjustDialog, inventoryKey, PurchaseDialog } from "@/components/inventory/stock-dialogs";
import { CATEGORY_LABELS } from "@/components/product-grid";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSpinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import type { InventoryItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS = {
  ok: { label: "In stock", variant: "default" },
  low: { label: "Low", variant: "warning" },
  out: { label: "Out", variant: "destructive" },
  untracked: { label: "Not tracked", variant: "muted" },
} as const;

function InventoryScreen() {
  const { data, isPending, error } = useQuery({
    queryKey: inventoryKey,
    queryFn: async () => (await api<{ items: InventoryItem[] }>("/inventory")).items,
  });
  const [lowOnly, setLowOnly] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "purchase" | "adjust"; item: InventoryItem } | null>(
    null,
  );
  const tracked = (data ?? []).filter((p) => p.trackStock && p.isActive);
  const lowCount = tracked.filter((p) => p.status === "low" || p.status === "out").length;
  const shown = lowOnly ? tracked.filter((p) => p.status === "low" || p.status === "out") : tracked;

  return (
    <>
      <PageHeader
        title="Inventory"
        text="Stock in selling units. Every sale takes stock off the shelf straight away."
        action={
          <Link href="/admin/inventory/opening/" className={buttonVariants({ variant: "outline" })}>
            <ClipboardCheck /> Stock count
          </Link>
        }
      />
      <div className="mb-4 flex gap-2" role="tablist" aria-label="Filter">
        <Button
          role="tab"
          aria-selected={!lowOnly}
          size="sm"
          variant={lowOnly ? "outline" : "default"}
          onClick={() => setLowOnly(false)}
        >
          All ({tracked.length})
        </Button>
        <Button
          role="tab"
          aria-selected={lowOnly}
          size="sm"
          variant={lowOnly ? "default" : "outline"}
          onClick={() => setLowOnly(true)}
        >
          Low or out ({lowCount})
        </Button>
      </div>
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : !shown.length ? (
        <EmptyState icon={PackagePlus} title={lowOnly ? "Nothing is low" : "No tracked products"} />
      ) : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {shown.map((p) => (
            <li key={p.id}>
              <Card
                className={cn(
                  "grid gap-3 p-4",
                  p.status === "out" && "border-destructive/40",
                  p.status === "low" && "border-warning/50",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{p.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {CATEGORY_LABELS[p.category]} · box of {p.unitsPerBox} · low at{" "}
                      {p.lowStockLevel}
                      {p.lastPurchase
                        ? ` · last bought ${p.lastPurchase.purchasedOn}`
                        : " · never bought"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={cn(
                        "text-2xl font-bold tabular-nums",
                        p.quantity < 0 && "text-destructive",
                      )}
                    >
                      {p.quantity}
                    </p>
                    <Badge variant={STATUS[p.status].variant}>{STATUS[p.status].label}</Badge>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Button
                    size="sm"
                    onClick={() => setDialog({ kind: "purchase", item: p })}
                    aria-label={`Purchase ${p.name}`}
                  >
                    <PackagePlus /> Purchase
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDialog({ kind: "adjust", item: p })}
                    aria-label={`Adjust ${p.name}`}
                  >
                    <SlidersHorizontal /> Adjust
                  </Button>
                  <Link
                    href={`/admin/inventory/history/?productId=${p.id}`}
                    className={buttonVariants({ size: "sm", variant: "outline" })}
                    aria-label={`History of ${p.name}`}
                  >
                    <History /> History
                  </Link>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {dialog?.kind === "purchase" && (
        <PurchaseDialog item={dialog.item} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "adjust" && (
        <AdjustDialog item={dialog.item} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

export default function InventoryPage() {
  return (
    <RequireRole roles={["admin"]}>
      <InventoryScreen />
    </RequireRole>
  );
}
