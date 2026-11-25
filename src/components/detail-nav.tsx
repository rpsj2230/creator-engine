"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

// Previous / next on a detail page, in the order of the list the owner came
// from (Needs me → Approve posts, a month of posts, …), with the ← and →
// keys. A list remembers its order when one of its items is opened; a page
// opened directly falls back to the order the server gives.

export type NavItem = { href: string; title: string };
type Stored = { name: string; items: NavItem[] };

const KEY = "detail-nav";

const readStored = (): Stored | null => {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    return Array.isArray(parsed?.items) ? parsed : null;
  } catch {
    return null;
  }
};

// Wraps a list: opening any of its items remembers the list's order.
export function ListNavScope({ name, items, children }: { name: string; items: NavItem[]; children: ReactNode }) {
  return (
    <div
      onClickCapture={(e) => {
        const link = (e.target as HTMLElement).closest("a");
        const href = link?.getAttribute("href");
        if (!href || !items.some((i) => i.href === href)) return;
        try {
          window.sessionStorage.setItem(KEY, JSON.stringify({ name, items: items.slice(0, 500) } satisfies Stored));
        } catch {
          // Private windows may refuse storage; the server's order is used then.
        }
      }}
    >
      {children}
    </div>
  );
}

// Typing in a box, or using a video's own arrow keys, never changes page.
const typing = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return el.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || tag === "AUDIO";
};

export function DetailNav({ current, fallback, fallbackName }: { current: string; fallback: NavItem[]; fallbackName: string }) {
  const router = useRouter();
  const [stored, setStored] = useState<Stored | null>(null);
  useEffect(() => {
    // Read once on arrival; the server's order stands if this page is not in it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStored(readStored());
  }, []);
  const list = useMemo<Stored>(() => (stored && stored.items.some((i) => i.href === current) ? stored : { name: fallbackName, items: fallback }), [stored, current, fallback, fallbackName]);
  const at = list.items.findIndex((i) => i.href === current);
  const prev = at > 0 ? list.items[at - 1] : null;
  const next = at >= 0 && at < list.items.length - 1 ? list.items[at + 1] : null;

  useEffect(() => {
    if (prev) router.prefetch(prev.href);
    if (next) router.prefetch(next.href);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || typing(e.target)) return;
      if (e.key === "ArrowLeft" && prev) router.push(prev.href);
      else if (e.key === "ArrowRight" && next) router.push(next.href);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, router]);

  if (at < 0 || list.items.length < 2) return null;
  return (
    <nav className="mb-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Previous and next">
      {prev ? (
        <Link href={prev.href} className="btn-secondary min-h-9 max-w-[45%] px-3" title={`Previous (← key): ${prev.title}`}>
          <span aria-hidden>←</span> <span className="truncate">Previous</span>
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">← Previous</span>
      )}
      <span className="hint">
        {at + 1} of {list.items.length} · {list.name}
      </span>
      {next ? (
        <Link href={next.href} className="btn-secondary min-h-9 max-w-[45%] px-3" title={`Next (→ key): ${next.title}`}>
          <span className="truncate">Next</span> <span aria-hidden>→</span>
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">Next →</span>
      )}
      <span className="hint hidden sm:inline">Tip: use the ← and → keys.</span>
    </nav>
  );
}
