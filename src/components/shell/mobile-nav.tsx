"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Menu, X } from "lucide-react";
import { SidebarNav } from "./nav";

// The menu on a phone: a panel over the page. It is drawn at the page's top
// level (a portal), because the header's blur effect would otherwise confine
// a fixed panel to the header's own 56 pixels. The list scrolls when it is
// taller than the screen, the page behind does not scroll, and Escape or a
// tap outside closes it.
export function MobileNav({ unread, needsMe = 0, setupAttention = 0, setupBy = {} }: { unread: number; needsMe?: number; setupAttention?: number; setupBy?: Record<string, number> }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const panel = (
    <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col border-r border-border bg-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="flex items-center gap-2 font-bold">
            <span className="logo h-6" aria-hidden="true" />
            Social Media
          </span>
          <button type="button" className="btn-secondary min-h-0 px-2 py-2" aria-label="Close menu" onClick={() => setOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          <SidebarNav unread={unread} needsMe={needsMe} setupAttention={setupAttention} setupBy={setupBy} onNavigate={() => setOpen(false)} />
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        className="btn-secondary min-h-0 px-2 py-2 md:hidden"
        aria-label="Open menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu className="h-5 w-5" />
      </button>
      {open && mounted && createPortal(panel, document.body)}
    </>
  );
}
