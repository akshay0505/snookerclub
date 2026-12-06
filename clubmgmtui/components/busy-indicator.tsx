"use client";

import { useIsFetching } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { actionsStore } from "@/lib/api";

/**
 * Shows a thin moving bar and a "Working…" chip while a change is being saved or a screen is
 * loading for the first time. Hidden for the first 400 ms, so quick calls never flash it, and
 * never shown for background refreshes of data already on screen.
 */
export function BusyIndicator() {
  const actions = useSyncExternalStore(
    actionsStore.subscribe,
    actionsStore.get,
    actionsStore.getServer,
  );
  const firstLoads = useIsFetching({ predicate: (q) => q.state.status === "pending" });
  if (!actions && !firstLoads) return null;
  return (
    <div className="busy-delayed pointer-events-none" role="status" aria-live="polite">
      <div className="fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-primary/20">
        <div className="busy-bar h-full w-2/5 bg-primary" />
      </div>
      <div className="fixed bottom-20 right-4 z-[60] flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm font-medium shadow-lg md:bottom-4">
        <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
        Working…
      </div>
    </div>
  );
}
