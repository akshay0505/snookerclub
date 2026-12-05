"use client";

import { AlertTriangle, Info, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { useDash, type InsightCard } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

const ICON = { warning: AlertTriangle, info: Info, good: ThumbsUp };

/** Up to six plain-language cards from fixed rules. Each says the window it looked at. */
export function InsightCards() {
  const { data } = useDash<{ items: InsightCard[]; more: number }>("/dashboard/insights");
  if (!data) return null;
  if (!data.items.length)
    return (
      <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
        Nothing needs your attention right now.
      </p>
    );
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Things to look at">
      {data.items.map((c) => {
        const Icon = ICON[c.tone];
        return (
          <li key={c.key}>
            <Link
              href={c.link}
              className={cn(
                "grid h-full gap-1 rounded-lg border bg-card p-4 hover:bg-muted",
                c.tone === "warning" && "border-warning/40",
              )}
              data-insight={c.key}
            >
              <span
                className={cn(
                  "flex items-center gap-2 text-sm font-semibold",
                  c.tone === "warning" ? "text-warning" : c.tone === "good" ? "text-primary" : "",
                )}
              >
                <Icon className="size-4" aria-hidden /> {c.title}
              </span>
              <span className="text-sm">{c.text}</span>
              <span className="text-xs text-muted-foreground">Window: {c.window}</span>
            </Link>
          </li>
        );
      })}
      {data.more > 0 && (
        <li className="self-center text-sm text-muted-foreground">and {data.more} more below</li>
      )}
    </ul>
  );
}
