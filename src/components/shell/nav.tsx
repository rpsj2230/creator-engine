"use client";

import Link from "@/components/app-link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import {
  Activity,
  Archive,
  ChevronRight,
  HardDrive,
  BookOpen,
  Bot,
  BrainCircuit,
  CalendarDays,
  Compass,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  Send,
  Settings,
  Plug,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: LucideIcon };

// The everyday menu: what is used every day, always in view.
const MAIN: Item[] = [
  { href: "/needs-me", label: "Needs me", icon: Inbox },
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/content", label: "Posts", icon: CalendarDays },
  { href: "/content/reserve", label: "Reserve shelf", icon: Archive },
  { href: "/brain", label: "Brand Brain", icon: BrainCircuit },
];

// Setup and health: opened when needed (alerts are under the bell at the top).
const SETUP: Item[] = [
  { href: "/publish", label: "Channels", icon: Send },
  { href: "/ai", label: "AI Gateway", icon: Bot },
  { href: "/storage", label: "Storage", icon: HardDrive },
  { href: "/connections", label: "Connections", icon: Plug },
  { href: "/system-check", label: "System check", icon: Activity },
  { href: "/todo", label: "To-do and quality plan", icon: ListChecks },
  { href: "/discovery", label: "Brand Discovery", icon: Compass },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/guide", label: "Guide", icon: BookOpen },
];

const ITEMS: Item[] = [...MAIN, ...SETUP];
const OPEN_KEY = "menu.setup.open";
const OPEN_EVENT = "menu-setup-open";
const subscribeOpen = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener(OPEN_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(OPEN_EVENT, onChange);
  };
};
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
};

function matches(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
// Only the closest menu item is marked (Reserve shelf, not also Posts).
function isActive(pathname: string, href: string) {
  if (!matches(pathname, href)) return false;
  return !ITEMS.some((item) => item.href.length > href.length && item.href.startsWith(href) && matches(pathname, item.href));
}

// What a marked item under Setup and health is waiting for.
const SETUP_WHY: Record<string, (n: number) => string> = {
  "/todo": (n) => `${n} setup to-do${n === 1 ? "" : "s"} only you can do`,
  "/publish": (n) => `${n} channel connection${n === 1 ? "" : "s"} ended or ending soon`,
  "/storage": () => "The TeraBox archive stopped",
};

export function SidebarNav({ needsMe = 0, setupAttention = 0, setupBy = {}, onNavigate }: { unread?: number; needsMe?: number; setupAttention?: number; setupBy?: Record<string, number>; onNavigate?: () => void }) {
  const pathname = usePathname();
  const inSetup = SETUP.some((item) => isActive(pathname, item.href));
  // Closed by default. It opens on its own pages, and stays as the owner left
  // it (remembered in this browser). A click here changes it for this page.
  const stored = useSyncExternalStore(subscribeOpen, readOpen, () => false);
  const [override, setOverride] = useState<{ path: string; open: boolean } | null>(null);
  const open = override && override.path === pathname ? override.open : stored || inSetup;
  const toggle = () => {
    const next = !open;
    setOverride({ path: pathname, open: next });
    try {
      localStorage.setItem(OPEN_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(OPEN_EVENT));
    } catch {
      // The choice is simply not remembered.
    }
  };
  const link = ({ href, label, icon: Icon }: Item) => {
    const active = isActive(pathname, href);
    return (
      <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn("nav-link", active && "nav-link-active")}>
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span className="flex-1">{label}</span>
        {href === "/needs-me" && needsMe > 0 && (
          <span className="rounded-full bg-warn px-1.5 py-0.5 text-xs font-semibold text-bg" title={`${needsMe} waiting for you`}>
            {needsMe}
          </span>
        )}
        {(setupBy[href] ?? 0) > 0 && (
          <span className="rounded-full bg-warn px-1.5 py-0.5 text-xs font-semibold text-bg" title={SETUP_WHY[href]?.(setupBy[href]) ?? "Needs you"}>
            {setupBy[href]}
          </span>
        )}
      </Link>
    );
  };
  return (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {MAIN.map(link)}
      <div className="my-2 border-t border-border" />
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls="menu-setup" className="nav-link w-full text-left">
        <ChevronRight className={cn("h-[18px] w-[18px] shrink-0 transition-transform", open && "rotate-90")} aria-hidden="true" />
        <span className="flex-1">Setup and health</span>
        {setupAttention > 0 && (
          <span
            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-warn px-1 text-xs font-bold text-bg"
            title={Object.entries(setupBy).map(([href, n]) => SETUP_WHY[href]?.(n)).filter(Boolean).join("; ") || `${setupAttention} to set up or fix`}
          >
            !
          </span>
        )}
      </button>
      {open && (
        <div id="menu-setup" className="flex flex-col gap-1 pl-3">
          {SETUP.map(link)}
        </div>
      )}
    </nav>
  );
}
