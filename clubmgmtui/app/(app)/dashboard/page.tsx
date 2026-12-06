"use client";

import { CalendarCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import {
  CREDIT_FILTERS,
  CreditCentre,
  type CreditFilter,
} from "@/components/dashboard/credit-centre";
import {
  CustomersSection,
  Fold,
  ItemsSection,
  OffersSection,
  UtilisationSection,
  WatchlistSection,
} from "@/components/dashboard/details";
import { InsightCards } from "@/components/dashboard/insight-cards";
import {
  CreditHistoryCharts,
  RevenueChart,
  WeekdayAndMix,
} from "@/components/dashboard/money-charts";
import { TodayStrip } from "@/components/dashboard/today-strip";
import { RequireRole } from "@/components/require-role";
import { buttonVariants } from "@/components/ui/button";
import { PageSpinner } from "@/components/ui/spinner";

const FOLDS = [
  { id: "utilisation", title: "Table use and busy hours", body: UtilisationSection },
  { id: "items", title: "Items, profit and stock", body: ItemsSection },
  { id: "customers", title: "Customers", body: CustomersSection },
  { id: "memberships", title: "Memberships, discounts and rounding", body: OffersSection },
  { id: "watchlist", title: "Watchlist", body: WatchlistSection },
] as const;

function FromQuery() {
  const params = useSearchParams();
  const section = params.get("section");
  const filterParam = params.get("filter");
  // A new link (from an insight card) starts the page fresh with that section open.
  return (
    <Dashboard key={`${section}-${filterParam}`} section={section} filterParam={filterParam} />
  );
}

function Dashboard({
  section,
  filterParam,
}: {
  section: string | null;
  filterParam: string | null;
}) {
  const filter = (
    CREDIT_FILTERS.some((f) => f.value === filterParam) ? filterParam : "all"
  ) as CreditFilter;
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(section ? [section === "discounts" ? "memberships" : section] : []),
  );

  useEffect(() => {
    if (!section) return;
    const id = section === "discounts" ? "memberships" : section;
    requestAnimationFrame(() =>
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }),
    );
  }, [section]);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Dashboard"
        text="Today at a glance, who owes what, and how the club is doing."
        action={
          <Link href="/day-closing/" className={buttonVariants({ variant: "outline", size: "sm" })}>
            <CalendarCheck /> Day closing
          </Link>
        }
      />
      <TodayStrip />
      <section aria-label="Insights" className="grid gap-3">
        <h2 className="text-lg font-semibold">Worth a look</h2>
        <InsightCards />
      </section>
      <CreditCentre initialFilter={filter} />
      <section aria-label="Revenue" className="grid gap-3">
        <h2 className="text-lg font-semibold">Revenue</h2>
        <RevenueChart />
        <WeekdayAndMix />
      </section>
      <section aria-label="Credit history" className="grid gap-3">
        <h2 className="text-lg font-semibold">Credit over time</h2>
        <CreditHistoryCharts />
      </section>
      <div className="grid gap-3">
        {FOLDS.map((f) => (
          <Fold
            key={f.id}
            id={f.id}
            title={f.title}
            open={open.has(f.id)}
            onToggle={() =>
              setOpen((o) => {
                const n = new Set(o);
                if (n.has(f.id)) n.delete(f.id);
                else n.add(f.id);
                return n;
              })
            }
          >
            <f.body />
          </Fold>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <RequireRole roles={["admin"]}>
      <Suspense fallback={<PageSpinner />}>
        <FromQuery />
      </Suspense>
    </RequireRole>
  );
}
