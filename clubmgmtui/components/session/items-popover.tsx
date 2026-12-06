"use client";

import * as Popover from "@radix-ui/react-popover";
import { useRef, useState } from "react";
import { Money } from "../money";

type Item = { name: string; quantity: number; amountPaise: number };

/**
 * An items total that lists what was bought: on hover with a mouse, on tap on a phone.
 * Keeps table rows one line high instead of listing every product in the row.
 */
export function ItemsPopover({ items, totalPaise }: { items: Item[]; totalPaise: number }) {
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hover = (next: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(closing.current);
    if (next) setOpen(true);
    // A short delay lets the pointer move from the amount onto the list without it closing.
    else closing.current = setTimeout(() => setOpen(false), 120);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="cursor-pointer font-medium underline decoration-dotted underline-offset-4 hover:text-primary"
        aria-label={`Items: ${items.map((i) => `${i.name} × ${i.quantity}`).join(", ")}`}
        onPointerEnter={hover(true)}
        onPointerLeave={hover(false)}
      >
        <Money paise={totalPaise} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          onPointerEnter={hover(true)}
          onPointerLeave={hover(false)}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 min-w-52 rounded-lg border bg-card p-3 text-sm shadow-lg"
        >
          <ul className="grid gap-1" aria-label="Items">
            {items.map((i) => (
              <li key={i.name} className="flex justify-between gap-4">
                <span>
                  {i.name} <span className="text-muted-foreground">× {i.quantity}</span>
                </span>
                <Money paise={i.amountPaise} />
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between border-t pt-2 font-semibold">
            <span>Items total</span>
            <Money paise={totalPaise} />
          </div>
          <Popover.Arrow className="fill-card" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
