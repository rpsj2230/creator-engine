"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Archive,
  Bell,
  BookOpen,
  Bot,
  BrainCircuit,
  CalendarDays,
  Compass,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  PenLine,
  Send,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/needs-me", label: "Needs me", icon: Inbox },
  { href: "/todo", label: "To-do and quality plan", icon: ListChecks },
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/discovery", label: "Brand Discovery", icon: Compass },
  { href: "/brain", label: "Brand Brain", icon: BrainCircuit },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/content", label: "Posts", icon: CalendarDays },
  { href: "/content/batch", label: "Write with ChatGPT", icon: PenLine },
  { href: "/content/reserve", label: "Reserve shelf", icon: Archive },
  { href: "/publish", label: "Channels", icon: Send },
  { href: "/ai", label: "AI Gateway", icon: Bot },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/system-check", label: "System check", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/guide", label: "Guide", icon: BookOpen },
];

function matches(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
// Only the closest menu item is marked (Reserve shelf, not also Posts).
function isActive(pathname: string, href: string) {
  if (!matches(pathname, href)) return false;
  return !ITEMS.some((item) => item.href.length > href.length && item.href.startsWith(href) && matches(pathname, item.href));
}

export function SidebarNav({ unread, needsMe = 0, onNavigate }: { unread: number; needsMe?: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn("nav-link", active && "nav-link-active")}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span className="flex-1">{label}</span>
            {href === "/notifications" && unread > 0 && (
              <span className="rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold text-accent-text">{unread}</span>
            )}
            {href === "/needs-me" && needsMe > 0 && (
              <span className="rounded-full bg-warn px-1.5 py-0.5 text-xs font-semibold text-bg" title={`${needsMe} waiting for you`}>{needsMe}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
