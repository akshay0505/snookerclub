"use client";

import { Toaster as Sonner } from "sonner";
export { toast } from "sonner";

export function Toaster() {
  return <Sonner position="top-center" richColors closeButton theme="system" />;
}
