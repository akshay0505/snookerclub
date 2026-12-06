"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Suspense } from "react";
import { RequireRole } from "@/components/require-role";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageSpinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import type { StockMovement } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const REASON: Record<StockMovement["reason"], string> = {
  opening: "Stock count",
  purchase: "Purchase",
  sale: "Sold",
  sale_reversal: "Returned to stock",
  adjustment: "Adjustment",
};

type Page = {
  product: { id: string; name: string; unitLabel: string };
  quantity: number;
  items: StockMovement[];
  nextCursor: string | null;
};

function History({ productId }: { productId: string }) {
  const { data: settings } = useSettings();
  const q = useInfiniteQuery({
    queryKey: ["stock-movements", productId],
    queryFn: ({ pageParam }) =>
      api<Page>(
        `/stock/movements?productId=${productId}&limit=50${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  if (q.isPending) return <PageSpinner />;
  if (q.error) return <p className="text-destructive">{errorText(q.error)}</p>;
  const first = q.data.pages[0]!;
  const items = q.data.pages.flatMap((p) => p.items);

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
        <h1 className="flex-1 text-2xl font-bold">{first.product.name}</h1>
        <p className="text-right">
          <span className="text-2xl font-bold tabular-nums">{first.quantity}</span>
          <span className="block text-xs text-muted-foreground">in stock</span>
        </p>
      </div>
      {!items.length ? (
        <p className="text-muted-foreground">
          No stock history yet. Enter a stock count or a purchase.
        </p>
      ) : (
        <ul className="grid gap-2">
          {items.map((m) => (
            <li key={m.id}>
              <Card className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {REASON[m.reason]}
                    {m.note ? (
                      <span className="font-normal text-muted-foreground"> · {m.note}</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(m.createdAt, settings?.timezone)} ·{" "}
                    {m.createdByName ?? "System"}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p
                    className={cn(
                      "font-bold",
                      m.quantityDelta > 0 ? "text-primary" : "text-destructive",
                    )}
                  >
                    {m.quantityDelta > 0 ? "+" : ""}
                    {m.quantityDelta}
                  </p>
                  <p className="text-xs text-muted-foreground">→ {m.balanceAfter}</p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <Button
          variant="outline"
          className="justify-self-center"
          loading={q.isFetchingNextPage}
          onClick={() => q.fetchNextPage()}
        >
          Load older
        </Button>
      )}
    </div>
  );
}

function FromQuery() {
  const id = useSearchParams().get("productId");
  return id ? (
    <History productId={id} />
  ) : (
    <p className="text-muted-foreground">No product selected.</p>
  );
}

export default function HistoryPage() {
  return (
    <RequireRole roles={["admin"]}>
      <Suspense fallback={<PageSpinner />}>
        <FromQuery />
      </Suspense>
    </RequireRole>
  );
}
