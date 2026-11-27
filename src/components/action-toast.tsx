"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

// Messages from buttons that work in place (no page reload): shown fixed at
// the top of the window, like the page's own messages, and kept on screen
// even when the row the button was on leaves the list.

type Toast = { id: number; ok: boolean; message: string };
const EVENT = "app-action-toast";

export function showActionToast(ok: boolean, message: string) {
  window.dispatchEvent(new CustomEvent<Omit<Toast, "id">>(EVENT, { detail: { ok, message } }));
}

export function ActionToaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    let next = 1;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<Omit<Toast, "id">>).detail;
      const toast = { id: next++, ...detail };
      setToasts((list) => [...list.slice(-2), toast]);
      if (toast.ok) window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== toast.id)), 9000);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 top-3 z-50 mx-auto flex max-w-2xl flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.ok ? "status" : "alert"}
          className={`pointer-events-auto relative rounded-lg border bg-surface py-3 pl-4 pr-11 text-sm shadow-lg ${t.ok ? "border-accent text-text" : "border-danger text-danger"}`}
        >
          {t.message}
          <button type="button" onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))} aria-label="Close" className="absolute right-2 top-2 rounded p-1 text-muted hover:bg-surface-2 hover:text-text">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
