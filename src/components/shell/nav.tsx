"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  Bot,
  BrainCircuit,
  CalendarClock,
  CalendarDays,
  Compass,
  LayoutDashboard,
  Megaphone,
  Send,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/discovery", label: "Brand Discovery", icon: Compass },
  { href: "/brain", label: "Brand Brain", icon: BrainCircuit },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/content", label: "Content", icon: CalendarDays },
  { href: "/schedule", label: "Schedule", icon: CalendarClock },
  { href: "/publish", label: "Publishing", icon: Send },
  { href: "/ai", label: "AI Gateway", icon: Bot },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/system-check", label: "System check", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ unread, onNavigate }: { unread: number; onNavigate?: () => void }) {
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
          </Link>
        );
      })}
    </nav>
  );
}
