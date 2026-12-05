"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { Card } from "@/components/ui/card";
import { NAV_ITEMS } from "@/lib/nav";

export default function MorePage() {
  return (
    <RequireRole roles={["admin"]}>
      <PageHeader title="Manage" />
      <Card className="divide-y">
        {NAV_ITEMS.filter((i) => !i.primary).map((i) => (
          <Link
            key={i.href}
            href={i.href}
            className="flex min-h-14 items-center gap-3 px-4 hover:bg-muted"
          >
            <i.icon className="size-5 text-primary" />
            <span className="flex-1 font-medium">{i.label}</span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        ))}
      </Card>
    </RequireRole>
  );
}
