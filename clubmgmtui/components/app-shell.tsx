"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyRound, LogOut, UserRound } from "lucide-react";
import { useLogout, useMe, useSettings } from "@/lib/auth";
import { MORE_ITEM, NAV_ITEMS } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";
import { Badge } from "./ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { data: me } = useMe();
  const { data: settings } = useSettings();
  const logout = useLogout();
  const pathname = usePathname();
  const items = NAV_ITEMS.filter((i) => me && i.roles.includes(me.role));
  const bottomItems = [
    ...items.filter((i) => i.primary),
    ...(me?.role === "admin" ? [MORE_ITEM] : []),
  ];
  const moreActive =
    items.some((i) => !i.primary && isActive(pathname, i.href)) ||
    isActive(pathname, MORE_ITEM.href);
  const sections = [
    { key: "daily", label: null, items: items.filter((i) => i.section === "daily") },
    { key: "manage", label: "Manage", items: items.filter((i) => i.section === "manage") },
  ].filter((s) => s.items.length);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-header-border bg-header text-header-foreground pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center gap-3 px-4">
          <Link href="/" className="flex min-w-0 items-center gap-2">
            <Logo className="size-8" />
            <span className="truncate font-bold">{settings?.clubName ?? "Snooker Club"}</span>
          </Link>
          <div className="ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger
                className="flex h-11 items-center gap-2 rounded-full pl-1 pr-3 hover:bg-header-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-header-muted"
                aria-label="Account menu"
              >
                <span className="flex size-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                  {me?.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden text-sm font-medium sm:inline">{me?.name}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>
                  <div className="flex items-center gap-2">
                    <UserRound className="size-4 text-muted-foreground" />
                    <span className="font-semibold">{me?.name}</span>
                    <Badge variant={me?.role === "admin" ? "default" : "muted"}>{me?.role}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">@{me?.username}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/change-password/">
                    <KeyRound /> Change password
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => logout.mutate()} className="text-destructive">
                  <LogOut /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <nav
          aria-label="Main"
          className="hidden w-56 shrink-0 border-r bg-card p-3 md:sticky md:top-14 md:block md:h-[calc(100dvh-3.5rem)] md:self-start md:overflow-y-auto"
        >
          {sections.map((section) => (
            <div key={section.key} className="mb-4">
              {section.label && (
                <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {section.label}
                </p>
              )}
              <ul className="grid gap-1">
                {section.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(
                        "flex h-11 items-center gap-3 rounded-md px-3 text-sm font-medium hover:bg-muted",
                        isActive(pathname, item.href) &&
                          "bg-accent text-accent-foreground hover:bg-accent",
                      )}
                    >
                      <item.icon className="size-5" />
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <main className="flex min-w-0 flex-1 flex-col px-4 pb-28 pt-5 md:px-8 md:pb-10">
          {children}
        </main>
      </div>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex">
          {bottomItems.map((item) => (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                className={cn(
                  "flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground",
                  (item.href === MORE_ITEM.href ? moreActive : isActive(pathname, item.href)) &&
                    "text-primary",
                )}
              >
                <item.icon className="size-5" />
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export function PageHeader({
  title,
  text,
  action,
}: {
  title: string;
  text?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {text && <p className="mt-1 text-sm text-muted-foreground">{text}</p>}
      </div>
      {action}
    </div>
  );
}
