"use client";

import { ChevronDown } from "lucide-react";
import { useCollapsedCategories } from "@/lib/collapsed-categories";
import type { Product, ProductCategory } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Money } from "./money";
import { StockHint } from "./stock-hint";

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  cold_drink: "Cold drinks",
  water: "Water",
  cigarette: "Cigarettes",
  other: "Other",
};
const ORDER: ProductCategory[] = ["cold_drink", "water", "cigarette", "other"];

/** Large tap targets grouped by category. Tapping adds one. */
export function ProductGrid({
  products,
  onPick,
  disabled,
  counts,
}: {
  products: Product[];
  onPick: (p: Product) => void;
  disabled?: boolean;
  counts?: Record<string, number>;
}) {
  const { isCollapsed, toggle } = useCollapsedCategories();
  return (
    <div className="grid gap-4">
      {ORDER.map((cat) => {
        const list = products.filter((p) => p.category === cat);
        if (!list.length) return null;
        const collapsed = isCollapsed(cat);
        const panelId = `products-${cat}`;
        return (
          <section key={cat} aria-label={CATEGORY_LABELS[cat]}>
            <h3 className="mb-2">
              <button
                type="button"
                aria-expanded={!collapsed}
                aria-controls={panelId}
                onClick={() => toggle(cat)}
                className="-ml-1 flex min-h-9 items-center gap-1 rounded-md px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronDown
                  aria-hidden
                  className={cn("size-4 transition-transform", collapsed && "-rotate-90")}
                />
                {CATEGORY_LABELS[cat]}
                {collapsed && (
                  <span className="font-normal normal-case tracking-normal">· {list.length}</span>
                )}
              </button>
            </h3>
            <div
              id={panelId}
              hidden={collapsed}
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
            >
              {list.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(p)}
                  className={cn(
                    "relative flex min-h-16 flex-col items-start justify-center rounded-lg border bg-card px-3 py-2 text-left transition-colors",
                    "hover:bg-muted active:bg-accent disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  <span className="text-sm font-semibold leading-tight">{p.name}</span>
                  <Money paise={p.sellingPricePaise} className="text-sm text-muted-foreground" />
                  <StockHint product={p} />
                  {!!counts?.[p.id] && (
                    <span className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                      {counts[p.id]}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
