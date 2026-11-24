"use client";

import { useState } from "react";
import { Menu, X } from "lucide-react";
import { SidebarNav } from "./nav";

export function MobileNav({ unread, needsMe = 0 }: { unread: number; needsMe?: number }) {
  const [open, setOpen] = useState(false);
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
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute left-0 top-0 h-full w-72 max-w-[80%] border-r border-border bg-surface p-3 shadow-xl">
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="flex items-center gap-2 font-bold">
                <span className="logo h-6" aria-hidden="true" />
                Creator Engine
              </span>
              <button type="button" className="btn-secondary min-h-0 px-2 py-2" aria-label="Close menu" onClick={() => setOpen(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <SidebarNav unread={unread} needsMe={needsMe} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
