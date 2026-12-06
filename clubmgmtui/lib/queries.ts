"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type {
  BoardTable,
  CreditInfo,
  CreditSummary,
  CounterTab,
  Customer,
  Product,
  SessionDetail,
  SnookerTable,
  TableType,
  MembershipPlan,
  Membership,
} from "./types";

export const keys = {
  board: ["board"] as const,
  session: (id: string) => ["session", id] as const,
  reopened: ["sessions", "reopened"] as const,
  /** Under "board" so every board refresh also refreshes the stopped games. */
  held: ["board", "held"] as const,
  products: (all = false) => ["products", { all }] as const,
  tables: (all = false) => ["tables", { all }] as const,
  tableTypes: ["table-types"] as const,
  bills: (date?: string) => ["bills", date ?? "today"] as const,
  bill: (id: string) => ["bill", id] as const,
  customers: (q: string) => ["customers", q] as const,
  tabs: ["counter-tabs"] as const,
  customer: (id: string) => ["customer", id] as const,
  creditSummary: ["credit-summary"] as const,
  membership: (id: string) => ["membership", id] as const,
  plans: ["membership-plans"] as const,
  tab: (id: string) => ["counter-tab", id] as const,
};

/** Board and open sessions poll every 12 s; TanStack pauses polling while the tab is hidden. */
export const POLL_MS = 12_000;

export function useBoard() {
  return useQuery({
    queryKey: keys.board,
    queryFn: () => api<{ serverNow: string; tables: BoardTable[] }>("/board"),
    refetchInterval: POLL_MS,
  });
}

export function useSession(id: string | null) {
  return useQuery({
    queryKey: keys.session(id ?? ""),
    queryFn: () => api<{ serverNow: string; session: SessionDetail }>(`/sessions/${id}`),
    enabled: !!id,
    refetchInterval: POLL_MS,
  });
}

/** Games stopped for now that will be paid later. */
export function useHeld() {
  return useQuery({
    queryKey: keys.held,
    queryFn: () => api<{ serverNow: string; items: SessionDetail[] }>("/sessions?status=held"),
    refetchInterval: POLL_MS,
  });
}

export function useReopened() {
  return useQuery({
    queryKey: keys.reopened,
    queryFn: () => api<{ serverNow: string; items: SessionDetail[] }>("/sessions?status=reopened"),
    refetchInterval: POLL_MS * 2,
  });
}

export function useProducts(all = false) {
  return useQuery({
    queryKey: keys.products(all),
    queryFn: async () => (await api<{ items: Product[] }>(`/products${all ? "?all=1" : ""}`)).items,
    // Stock counts change as other phones sell.
    refetchInterval: POLL_MS * 2,
  });
}

export function useTables(all = false) {
  return useQuery({
    queryKey: keys.tables(all),
    queryFn: async () =>
      (await api<{ items: SnookerTable[] }>(`/tables${all ? "?all=1" : ""}`)).items,
    staleTime: 60_000,
  });
}

export function useTableTypes() {
  return useQuery({
    queryKey: keys.tableTypes,
    queryFn: async () => (await api<{ items: TableType[] }>("/table-types")).items,
  });
}

export function useCustomerSearch(q: string) {
  return useQuery({
    queryKey: keys.customers(q),
    queryFn: async () =>
      (await api<{ items: Customer[] }>(`/customers/search?q=${encodeURIComponent(q)}&limit=8`))
        .items,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function useOpenTabs() {
  return useQuery({
    queryKey: keys.tabs,
    queryFn: async () => (await api<{ items: CounterTab[] }>("/counter-tabs")).items,
    refetchInterval: POLL_MS,
  });
}

export function useTab(id: string | null) {
  return useQuery({
    queryKey: keys.tab(id ?? ""),
    queryFn: async () => (await api<{ tab: CounterTab }>(`/counter-tabs/${id}`)).tab,
    enabled: !!id,
    refetchInterval: POLL_MS,
  });
}

export function useCustomer(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.customer(id ?? ""),
    queryFn: async () => (await api<{ customer: Customer }>(`/customers/${id}`)).customer,
    enabled: !!id,
  });
}

/** The credit position of a saved, active customer, for the pay step. */
export function useCreditInfo(customerId: string | null | undefined): CreditInfo | null {
  const { data } = useCustomer(customerId);
  if (!data || data.isActive === false) return null;
  return {
    customerId: data.id,
    customerName: data.name,
    duePaise: data.duePaise ?? 0,
    limitPaise: data.creditLimitPaise ?? null,
  };
}

export function useCreditSummary() {
  return useQuery({
    queryKey: keys.creditSummary,
    queryFn: () => api<CreditSummary>("/credit/summary"),
    refetchInterval: 60_000,
  });
}

export function useMembership(customerId: string | null | undefined) {
  return useQuery({
    queryKey: keys.membership(customerId ?? ""),
    queryFn: () => api<Membership>(`/customers/${customerId}/membership`),
    enabled: !!customerId,
  });
}

export function usePlans() {
  return useQuery({
    queryKey: keys.plans,
    queryFn: async () => (await api<{ items: MembershipPlan[] }>("/membership-plans")).items,
  });
}
