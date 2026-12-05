import {
  BadgePercent,
  CalendarCheck,
  LayoutDashboard,
  Boxes,
  Percent,
  Contact,
  ClipboardList,
  Grid2x2,
  Layers,
  MoreHorizontal,
  Package,
  Receipt,
  Settings,
  ShoppingBasket,
  Tag,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "./types";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  /** Shown in the phone bottom bar. Everything else goes under "More". */
  primary?: boolean;
  section: "daily" | "manage";
}

/** Hiding items is a convenience only. The API enforces every role rule. */
export const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Tables",
    icon: Grid2x2,
    roles: ["admin", "worker"],
    primary: true,
    section: "daily",
  },
  {
    href: "/counter-sale/",
    label: "Counter",
    icon: ShoppingBasket,
    roles: ["admin", "worker"],
    primary: true,
    section: "daily",
  },
  {
    href: "/bills/",
    label: "Bills",
    icon: Receipt,
    roles: ["admin", "worker"],
    primary: true,
    section: "daily",
  },
  {
    href: "/customers/",
    label: "Customers",
    icon: Contact,
    roles: ["admin", "worker"],
    primary: true,
    section: "daily",
  },
  {
    href: "/dashboard/",
    label: "Dashboard",
    icon: LayoutDashboard,
    roles: ["admin"],
    section: "manage",
  },
  {
    href: "/day-closing/",
    label: "Day closing",
    icon: CalendarCheck,
    roles: ["admin"],
    section: "manage",
  },
  { href: "/admin/prices/", label: "Prices", icon: Tag, roles: ["admin"], section: "manage" },
  {
    href: "/admin/discounts/",
    label: "Discounts",
    icon: Percent,
    roles: ["admin"],
    section: "manage",
  },
  {
    href: "/admin/plans/",
    label: "Plans",
    icon: BadgePercent,
    roles: ["admin"],
    section: "manage",
  },
  {
    href: "/admin/tables/",
    label: "Tables setup",
    icon: Layers,
    roles: ["admin"],
    section: "manage",
  },
  {
    href: "/admin/inventory/",
    label: "Inventory",
    icon: Boxes,
    roles: ["admin"],
    section: "manage",
  },
  {
    href: "/admin/products/",
    label: "Products",
    icon: Package,
    roles: ["admin"],
    section: "manage",
  },
  { href: "/users/", label: "Users", icon: Users, roles: ["admin"], section: "manage" },
  {
    href: "/audit-log/",
    label: "Audit log",
    icon: ClipboardList,
    roles: ["admin"],
    section: "manage",
  },
  { href: "/settings/", label: "Settings", icon: Settings, roles: ["admin"], section: "manage" },
];

export const MORE_ITEM: NavItem = {
  href: "/more/",
  label: "More",
  icon: MoreHorizontal,
  roles: ["admin"],
  primary: true,
  section: "daily",
};
