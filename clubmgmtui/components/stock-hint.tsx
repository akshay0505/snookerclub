import type { Product } from "@/lib/types";
import { cn } from "@/lib/utils";

/** "12 left", "Low · 2 left", "Out of stock" / "2 short". Nothing for untracked products. */
export function stockHintText(p: Pick<Product, "availableQuantity" | "stockStatus">) {
  const q = p.availableQuantity;
  if (p.stockStatus === "untracked" || q === null) return null;
  if (q < 0) return `${-q} short`;
  if (q === 0) return "Out of stock";
  if (p.stockStatus === "low") return `Low · ${q} left`;
  return `${q} left`;
}

export function StockHint({
  product,
  className,
}: {
  product: Pick<Product, "availableQuantity" | "stockStatus">;
  className?: string;
}) {
  const text = stockHintText(product);
  if (!text) return null;
  return (
    <span
      className={cn(
        "text-xs font-medium",
        product.stockStatus === "out"
          ? "text-destructive"
          : product.stockStatus === "low"
            ? "text-warning"
            : "text-muted-foreground",
        className,
      )}
    >
      {text}
    </span>
  );
}
