"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { BusyIndicator } from "./busy-indicator";
import { Toaster } from "./ui/toaster";

function makeQueryClient() {
  const client: QueryClient = new QueryClient({
    // Any successful change may have sold or returned stock: refresh the availability counts.
    mutationCache: new MutationCache({
      onSuccess: () => client.invalidateQueries({ queryKey: ["products"] }),
    }),
    defaultOptions: {
      queries: { refetchOnWindowFocus: true, staleTime: 15_000 },
      mutations: { retry: false },
    },
  });
  return client;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster />
      <BusyIndicator />
    </QueryClientProvider>
  );
}
