"use client";

import Link from "@/components/app-link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

// Previous / next on a detail page, with the ← and → keys, in the order of
// the list the page was opened from. The list is worked out by the server
// (see lib/nav-lists) and named in the address (?from=…), which every
// previous / next link keeps, so the owner stays in the same list.

export type NavItem = { href: string; title: string };

// Kept so lists can still be wrapped; the order now travels in the address.
export function ListNavScope({ children }: { name?: string; items?: NavItem[]; children: ReactNode }) {
  return <>{children}</>;
}

// Typing in a box, or using a video's own arrow keys, never changes page.
const typing = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return el.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || tag === "AUDIO";
};

export function DetailNav({ current, items, name, query = "" }: { current: string; items: NavItem[]; name: string; query?: string }) {
  const router = useRouter();
  const at = items.findIndex((i) => i.href === current);
  const prev = at > 0 ? items[at - 1] : null;
  const next = at >= 0 && at < items.length - 1 ? items[at + 1] : null;
  const prevHref = prev ? `${prev.href}${query}` : null;
  const nextHref = next ? `${next.href}${query}` : null;

  useEffect(() => {
    // No preloading of the previous and next post: each one drew a whole page
    // on the server whether or not it was opened (see app-link.tsx).
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || typing(e.target)) return;
      if (e.key === "ArrowLeft" && prevHref) router.push(prevHref);
      else if (e.key === "ArrowRight" && nextHref) router.push(nextHref);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prevHref, nextHref, router]);

  if (at < 0 || items.length < 2) return null;
  return (
    <nav className="mb-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Previous and next">
      {prev && prevHref ? (
        <Link href={prevHref} className="btn-secondary min-h-9 px-3" title={`Previous (← key): ${prev.title}`}>
          <span aria-hidden>←</span> Previous
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">← Previous</span>
      )}
      <span className="hint">
        {at + 1} of {items.length} · {name}
      </span>
      {next && nextHref ? (
        <Link href={nextHref} className="btn-secondary min-h-9 px-3" title={`Next (→ key): ${next.title}`}>
          Next <span aria-hidden>→</span>
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">Next →</span>
      )}
      <span className="hint hidden sm:inline">Tip: use the ← and → keys.</span>
    </nav>
  );
}
