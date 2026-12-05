"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileUp, Search, UserPlus, Users } from "lucide-react";
import { Suspense, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { CreditSummaryCard } from "@/components/customers/credit-summary-card";
import { NewCustomerDialog } from "@/components/customers/new-customer-dialog";
import { Money } from "@/components/money";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { PageSpinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import type { Customer } from "@/lib/types";

function CustomersList() {
  const { data: me } = useMe();
  const initialDues = useSearchParams().get("hasDues") === "1";
  const [q, setQ] = useState("");
  const [owes, setOwes] = useState(initialDues);
  const [inactive, setInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const params = new URLSearchParams({ q, limit: "100" });
  if (owes) params.set("hasDues", "1");
  if (inactive) params.set("includeInactive", "1");
  const { data, isPending, error } = useQuery({
    queryKey: ["customers", params.toString()],
    queryFn: async () => (await api<{ items: Customer[] }>(`/customers?${params}`)).items,
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader
        title="Customers"
        text="Who owes what. Tap a customer to settle or see their history."
        action={
          <div className="flex flex-wrap gap-2">
            {me?.role === "admin" && (
              <Link href="/customers/import/" className={buttonVariants({ variant: "outline" })}>
                <FileUp /> Import balances
              </Link>
            )}
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> New customer
            </Button>
          </div>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search customers"
              placeholder="Name or phone"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter">
            <Button
              role="tab"
              aria-selected={!owes}
              size="sm"
              variant={owes ? "outline" : "default"}
              onClick={() => setOwes(false)}
            >
              Everyone
            </Button>
            <Button
              role="tab"
              aria-selected={owes}
              size="sm"
              variant={owes ? "default" : "outline"}
              onClick={() => setOwes(true)}
            >
              Owes money
            </Button>
            {me?.role === "admin" && (
              <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={inactive}
                  onChange={(e) => setInactive(e.target.checked)}
                />
                Show inactive
              </label>
            )}
          </div>
          {isPending ? (
            <PageSpinner />
          ) : error ? (
            <p className="text-destructive">{errorText(error)}</p>
          ) : !data.length ? (
            <EmptyState
              icon={Users}
              title={owes ? "Nobody owes money" : "No customers found"}
              text={
                q.trim()
                  ? `Nobody matches "${q.trim()}". Add them with New customer.`
                  : "Add one with New customer, or from the start-table and counter screens."
              }
            />
          ) : (
            <Card className="divide-y" role="region" aria-label="Customer list">
              {data.map((c) => (
                <Link
                  key={c.id}
                  href={`/customers/view/?id=${c.id}`}
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-muted/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {c.name} {c.isActive === false && <Badge variant="muted">inactive</Badge>}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {c.phone ?? "No phone"}
                    </span>
                  </span>
                  {c.duePaise ? (
                    <Money paise={c.duePaise} className="shrink-0 font-bold text-warning" />
                  ) : (
                    <span className="text-sm text-muted-foreground">Nothing due</span>
                  )}
                </Link>
              ))}
            </Card>
          )}
        </div>
        <aside className="hidden lg:block">
          <CreditSummaryCard />
        </aside>
      </div>
      {adding && <NewCustomerDialog initialName={q.trim()} onClose={() => setAdding(false)} />}
    </>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <CustomersList />
    </Suspense>
  );
}
