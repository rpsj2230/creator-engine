"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { X } from "lucide-react";

// The result of the last action, shown where it is always seen: fixed at the
// top of the window, whatever part of the page the button was on. A notice
// fades after a while; an error stays until it is closed. Once on screen, its
// text is taken out of the address, so reloading the page does not replay it.
// Pressing the same button again brings the text back into the address, which
// shows the message again even when it is word for word the same.
const NOTICE_MS = 15_000;

export function FlashToast({ error, notice }: { error?: string; notice?: string }) {
  const params = useSearchParams();
  const inAddress = params.get("error") ?? params.get("notice");
  const [arrival, setArrival] = useState(inAddress);
  const [open, setOpen] = useState(true);
  // A new result has arrived in the address: show it again.
  if (inAddress !== arrival) {
    setArrival(inAddress);
    if (inAddress) setOpen(true);
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("notice") || url.searchParams.has("error")) {
      url.searchParams.delete("notice");
      url.searchParams.delete("error");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [arrival]);

  useEffect(() => {
    if (error || !open) return;
    const timer = window.setTimeout(() => setOpen(false), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [error, open, arrival]);

  if (!open) return null;
  return (
    <div
      role={error ? "alert" : "status"}
      aria-live={error ? "assertive" : "polite"}
      className={`fixed inset-x-3 top-3 z-50 mx-auto max-h-[40vh] max-w-2xl overflow-auto rounded-lg border bg-surface py-3 pl-4 pr-11 text-sm shadow-lg ${
        error ? "border-danger text-danger" : "border-accent text-text"
      }`}
    >
      {error ?? notice}
      <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="absolute right-2 top-2 rounded p-1 text-muted hover:bg-surface-2 hover:text-text">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
