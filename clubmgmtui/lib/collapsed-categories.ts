"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Which product categories are collapsed, remembered in this browser (per device).
 * Shared by every screen that shows product buttons. A blocked or cleared storage
 * simply means everything shows expanded.
 */
const KEY = "sc.collapsedCategories";
const EVENT = "sc:collapsed-categories";

function read(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => e.key === KEY && onChange();
  window.addEventListener("storage", onStorage); // other tabs
  window.addEventListener(EVENT, onChange); // this tab
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(EVENT, onChange);
  };
}

export function useCollapsedCategories() {
  // The prerendered HTML uses "[]" (all expanded); the browser value applies on hydration.
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  const collapsed = useMemo(() => {
    try {
      const list: unknown = JSON.parse(raw);
      return new Set(
        Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [],
      );
    } catch {
      return new Set<string>();
    }
  }, [raw]);

  const toggle = useCallback(
    (category: string) => {
      const next = new Set(collapsed);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      try {
        window.localStorage.setItem(KEY, JSON.stringify([...next]));
      } catch {
        /* storage unavailable: the toggle just won't be remembered */
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [collapsed],
  );

  return { isCollapsed: (category: string) => collapsed.has(category), toggle };
}
