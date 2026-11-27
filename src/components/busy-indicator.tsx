"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Shows that something is happening whenever a button that does work is
// pressed, or a link opens another page. Without it, a press that takes a
// while looks like nothing happened. The pressed button shows a turning
// circle and cannot be pressed twice; a bar and a short message at the top
// say the work is under way, and after a few seconds the message says that
// it is still going. It clears when the page shows the result.
type Busy = { at: string; kind: "work" | "page" };

function Indicator() {
  const pathname = usePathname();
  const here = `${pathname}?${useSearchParams().toString()}`;
  const [busy, setBusy] = useState<Busy | null>(null);
  const [slow, setSlow] = useState(false);
  const pressed = useRef<HTMLElement | null>(null);
  const timers = useRef<number[]>([]);
  const observer = useRef<MutationObserver | null>(null);
  const hereRef = useRef(here);

  useEffect(() => {
    // A new address means the answer is in (a notice, an error, or the new page).
    hereRef.current = here;
    clear();
  }, [here]);

  function clear() {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    observer.current?.disconnect();
    observer.current = null;
    pressed.current?.removeAttribute("data-busy");
    pressed.current?.removeAttribute("aria-busy");
    pressed.current = null;
    setBusy(null);
    setSlow(false);
  }

  function start(kind: Busy["kind"], button: HTMLElement | null) {
    clear();
    if (button) {
      pressed.current = button;
      button.setAttribute("data-busy", "");
      button.setAttribute("aria-busy", "true");
    }
    setBusy({ at: hereRef.current, kind });
    timers.current.push(window.setTimeout(() => setSlow(true), 5000));
    // Never leave it on for ever.
    timers.current.push(window.setTimeout(clear, 5 * 60_000));
  }

  useEffect(() => {
    const onSubmit = (event: Event) => {
      const form = event.target as HTMLFormElement | null;
      // Search boxes and filters that only change the address are quick.
      if (!form || form.method?.toLowerCase() === "get" || form.dataset.quiet !== undefined) return;
      const submitter = (event as SubmitEvent).submitter;
      start("work", submitter instanceof HTMLElement ? submitter : null);
      // Some actions update the page in place without changing the address:
      // the first change to the page after a moment means the answer is in.
      const began = Date.now();
      const watch = new MutationObserver(() => {
        if (Date.now() - began < 600) return;
        watch.disconnect();
        timers.current.push(window.setTimeout(clear, 250));
      });
      observer.current = watch;
      watch.observe(document.querySelector("main") ?? document.body, { childList: true, subtree: true, characterData: true });
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a");
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const href = link.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      // Only pages of this app, and not the page already open. Addresses that
      // are files or sign-ins (/api/...) leave the app or download.
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start("page", null);
    };
    document.addEventListener("submit", onSubmit);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("submit", onSubmit);
      document.removeEventListener("click", onClick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!busy || busy.at !== here) return null;
  const message = busy.kind === "page" ? (slow ? "Still opening the page…" : "Opening…") : slow ? "Still working… AI, voice and video steps can take a minute or two." : "Working on it…";
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-50">
      <div className="busy-bar h-1 w-full bg-accent" />
      {(busy.kind === "work" || slow) && (
        <p className="mx-auto mt-2 flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-medium shadow">
          <span className="ai-spinner shrink-0" aria-hidden="true" />
          {message}
        </p>
      )}
    </div>
  );
}

export function BusyIndicator() {
  return (
    <Suspense fallback={null}>
      <Indicator />
    </Suspense>
  );
}
