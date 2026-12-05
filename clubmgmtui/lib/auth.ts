"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import type { ClubSettings, Me } from "./types";

export const meKey = ["auth", "me"] as const;
export const settingsKey = ["settings"] as const;

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => (await api<{ user: Me }>("/auth/me")).user,
    staleTime: 60_000,
    retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 2,
  });
}

export function useSettings(enabled = true) {
  return useQuery({
    queryKey: settingsKey,
    queryFn: async () => (await api<{ settings: ClubSettings }>("/settings")).settings,
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST", redirectOnAuthFailure: false }),
    onSettled: () => {
      qc.clear();
      // Full page load on purpose so nothing from the old session stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login/");
    },
  });
}
