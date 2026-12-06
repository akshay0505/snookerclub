"use client";

import Link from "next/link";
import { NotebookPen } from "lucide-react";
import { useCreditSummary } from "@/lib/queries";
import { Money } from "../money";
import { Card } from "../ui/card";

/** Pending credit and the top five who owe. Shown to everyone on the Tables home screen. */
export function CreditSummaryCard({ compact = false }: { compact?: boolean }) {
  const { data } = useCreditSummary();
  if (!data || (compact && !data.customersWithDues)) return null;
  return (
    <Card className="grid gap-3 p-4">
      <Link href="/customers/?hasDues=1" className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <NotebookPen className="size-5 text-warning" aria-hidden />
          <span>
            <span className="block text-xs text-muted-foreground">Pending credit</span>
            <Money paise={data.totalDuePaise} className="text-xl font-bold" />
          </span>
        </span>
        <span className="text-sm text-muted-foreground">
          {data.customersWithDues} {data.customersWithDues === 1 ? "customer" : "customers"}
        </span>
      </Link>
      {!!data.topDebtors.length && (
        <ul className="grid gap-1 border-t pt-2 text-sm">
          {data.topDebtors.map((d) => (
            <li key={d.id}>
              <Link
                href={`/customers/view/?id=${d.id}`}
                className="flex justify-between rounded px-1 py-1 hover:bg-muted"
              >
                <span className="truncate">{d.name}</span>
                <Money paise={d.duePaise} className="font-semibold" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
