import { Loader2 } from "lucide-react";

export function PageSpinner({ label = "Loading" }: { label?: string }) {
  return (
    <div
      className="flex flex-1 items-center justify-center py-16 text-muted-foreground"
      role="status"
    >
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** A small inline spinner for a card or section that is still loading. */
export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex justify-center py-4 text-muted-foreground" role="status">
      <Loader2 className="size-5 animate-spin" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}
