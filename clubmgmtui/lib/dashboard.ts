"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/** Every dashboard query key starts with "dashboard", so one invalidate refreshes them all. */
export const dashKey = (...parts: unknown[]) => ["dashboard", ...parts] as const;

export function useDash<T>(path: string, opts: { refetchMs?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: dashKey(path),
    queryFn: () => api<T>(path),
    refetchInterval: opts.refetchMs,
    enabled: opts.enabled ?? true,
  });
}

export interface Today {
  serverNow: string;
  businessDate: string;
  hours: {
    seconds: number;
    byTable: { tableId: string; name: string; seconds: number }[];
    byType: { tableTypeId: string; name: string; seconds: number }[];
  };
  running: {
    count: number;
    ofTables: number;
    sessions: {
      sessionId: string;
      tableName: string;
      customerName: string;
      status: "open" | "paused" | "held";
      playedSeconds: number;
      estimatePaise: number;
    }[];
  };
  earned: {
    totalPaise: number;
    tablePaise: number;
    itemPaise: number;
    membershipPaise: number;
    adjustmentPaise: number;
    bills: number;
    runningEstimatePaise: number;
  };
  received: { cashPaise: number; upiPaise: number; totalPaise: number };
  credit: { givenPaise: number; collectedPaise: number; netPaise: number };
  comparison: {
    window: string;
    basedOn: string[];
    hoursChangePercent: number | null;
    earnedChangePercent: number | null;
  };
  reminders: { unclosedDay: string | null; followupsDue: number };
}

export interface InsightCard {
  key: string;
  priority: 1 | 2 | 3;
  tone: "warning" | "info" | "good";
  title: string;
  text: string;
  window: string;
  link: string;
}

export interface Ageing {
  duePaise: number;
  overduePaise: number;
  oldestUnpaidDate: string | null;
  oldestAgeDays: number;
  overdueDays: number;
  buckets: Record<string, number>;
  hasUnknownDate: boolean;
}

export interface CreditRow {
  customerId: string;
  name: string;
  phone: string | null;
  creditLimitPaise: number | null;
  ageing: Ageing;
  lastPaymentDate: string | null;
  lastVisitDate: string | null;
  limitUsedPercent: number | null;
  followup: { id: string; note: string; promisedOn: string | null } | null;
  atRisk: boolean;
  nearLimit: boolean;
}

export interface CreditOverview {
  overdueAfterDays: number;
  totalOutstandingPaise: number;
  customersWithDues: number;
  overduePaise: number;
  overdueCustomers: number;
  unknownDatePaise: number;
  buckets: { key: string; label: string; amountPaise: number }[];
  month: { givenPaise: number; collectedPaise: number; collectionRatePercent: number | null };
  target: { targetPaise: number; met: boolean; abovePaise: number } | null;
  atRiskCustomers: number;
  nearLimitCustomers: number;
  followupsDue: number;
}

export interface RevenuePoint {
  key: string;
  tablePaise: number;
  itemPaise: number;
  membershipPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
  bills: number;
  previousTotalPaise: number;
  movingAveragePaise: number | null;
}

export interface Revenue {
  granularity: "day" | "month";
  comparedWith: string;
  points: RevenuePoint[];
  totals: { totalPaise: number; previousTotalPaise: number; changePercent: number | null };
}

export interface CreditHistory {
  points: {
    key: string;
    givenPaise: number;
    cancelledPaise: number;
    collectedPaise: number;
    writtenOffPaise: number;
    outstandingPaise: number;
    collectionRatePercent: number | null;
  }[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03-10" → "10 Mar"; "2026-03" → "Mar 26". */
export function shortDate(key: string) {
  const [y, m, d] = key.split("-");
  if (!d) return `${MONTHS[Number(m) - 1]} ${y!.slice(2)}`;
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

/** 27600 s → "7 h 40 m". */
export function hoursText(seconds: number) {
  const m = Math.floor(seconds / 60);
  return `${Math.floor(m / 60)} h ${m % 60} m`;
}

export function changeText(p: number | null) {
  if (p === null) return null;
  if (p === 0) return "same as usual";
  return `${Math.abs(p)}% ${p > 0 ? "above" : "below"} usual`;
}
