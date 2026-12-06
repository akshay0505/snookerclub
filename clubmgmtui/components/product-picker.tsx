"use client";

import { Loader2, Plus, Search, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Product, ProductCategory } from "@/lib/types";
import { Money } from "./money";
import { StockHint, stockHintText } from "./stock-hint";
import { CATEGORY_LABELS, ProductGrid } from "./product-grid";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

/** Categories always shown as quick-tap buttons. Everything else is found through search. */
export const QUICK_CATEGORIES: ProductCategory[] = ["cigarette"];

const MAX_RESULTS = 8;

/** Matches every word typed, anywhere in the name or category: "cola 250", "cig pack". */
export function matchProducts(products: Product[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return products;
  return products.filter((p) => {
    const hay = `${p.name} ${CATEGORY_LABELS[p.category]}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * Search box with a short result list (tap or Enter to add), plus quick-tap buttons
 * for the categories sold most often (cigarettes).
 */
export function ProductPicker({
  products,
  onPick,
  disabled,
  counts,
  adding,
}: {
  products: Product[];
  onPick: (p: Product) => void;
  disabled?: boolean;
  counts?: Record<string, number>;
  /** The product being saved right now, shown with a spinner until the server answers. */
  adding?: Product | null;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;
  const results = useMemo(
    () => (searching ? matchProducts(products, query) : []),
    [products, query, searching],
  );
  const quick = useMemo(
    () => products.filter((p) => QUICK_CATEGORIES.includes(p.category)),
    [products],
  );

  /** Add the product, clear the search and keep the keyboard up for the next one. */
  const pick = (p: Product) => {
    onPick(p);
    setQuery("");
    input.current?.focus();
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={input}
            type="search"
            aria-label="Search products"
            placeholder="Search drinks, water, snacks…"
            className="pl-9 pr-10 [&::-webkit-search-cancel-button]:appearance-none"
            value={query}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0] && !disabled) {
                e.preventDefault();
                pick(results[0]);
              }
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-0 top-0"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X />
            </Button>
          )}
        </div>

        {adding && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-medium"
          >
            <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
            Adding {adding.name}…
          </p>
        )}

        {searching &&
          (results.length ? (
            <ul
              className="grid divide-y overflow-hidden rounded-lg border bg-card"
              aria-label="Search results"
            >
              {results.slice(0, MAX_RESULTS).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => pick(p)}
                    className="flex min-h-12 w-full items-center gap-3 px-3 text-left hover:bg-muted active:bg-accent disabled:opacity-50 focus-visible:bg-muted focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {CATEGORY_LABELS[p.category]}
                        {stockHintText(p) && " · "}
                        <StockHint product={p} />
                      </span>
                    </span>
                    {!!counts?.[p.id] && (
                      <span className="rounded-full bg-primary px-2 text-xs font-bold text-primary-foreground">
                        {counts[p.id]}
                      </span>
                    )}
                    <Money paise={p.sellingPricePaise} className="font-semibold" />
                    <Plus className="size-5 text-primary" aria-hidden />
                  </button>
                </li>
              ))}
              {results.length > MAX_RESULTS && (
                <li className="px-3 py-2 text-xs text-muted-foreground">
                  {results.length - MAX_RESULTS} more. Type more of the name to narrow it down.
                </li>
              )}
            </ul>
          ) : (
            <p className="py-3 text-center text-sm text-muted-foreground">
              No product matches &quot;{query}&quot;.
            </p>
          ))}
      </div>

      {quick.length > 0 && (
        <ProductGrid
          products={quick}
          onPick={(p) => onPick(p)}
          disabled={disabled}
          counts={counts}
        />
      )}
    </div>
  );
}
