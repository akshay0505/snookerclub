"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { InventoryItem } from "@/lib/types";

/** Admin-only reminder on the home screen when anything is at or below its low-stock level. */
export function LowStockBanner() {
  const { data: me } = useMe();
  const { data } = useQuery({
    queryKey: ["inventory", "low"],
    queryFn: async () => (await api<{ items: InventoryItem[] }>("/inventory/low-stock")).items,
    enabled: me?.role === "admin",
    refetchInterval: 60_000,
  });
  if (me?.role !== "admin" || !data?.length) return null;
  const out = data.filter((p) => p.status === "out").length;
  const names = data
    .slice(0, 3)
    .map((p) => p.name)
    .join(", ");
  return (
    <Link
      href="/admin/inventory/"
      className="mb-4 flex items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm hover:bg-warning/15"
    >
      <AlertTriangle className="size-5 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">
          {data.length} {data.length === 1 ? "product is" : "products are"} low on stock
          {out ? ` (${out} out)` : ""}
        </span>
        <span className="block truncate text-muted-foreground">
          {names}
          {data.length > 3 ? ` and ${data.length - 3} more` : ""}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
