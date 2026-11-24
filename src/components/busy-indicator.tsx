"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Shows that something is happening whenever a button that does work is
// pressed. Every form in the app submits to the server; without this, a press
// that takes a while looks like nothing happened. The pressed button is dimmed
// and cannot be pressed twice, and a bar at the top says the work is under way.
// It clears when the page shows the result.
function Indicator() {
  const pathname = usePathname();
  const here = `${pathname}?${useSearchParams().toString()}`;
  // The address the page was on when work started. The result arrives as a new
  // address (a notice or an error), so the bar shows only while this matches.
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const pressed = useRef<HTMLElement | null>(null);
  const timers = useRef<number[]>([]);
  const hereRef = useRef(here);

  useEffect(() => {
    hereRef.current = here;
    // A new address means the answer is in: give the button back.
    pressed.current?.removeAttribute("data-busy");
    pressed.current?.removeAttribute("aria-busy");
    pressed.current = null;
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, [here]);

  useEffect(() => {
    const finish = () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
      pressed.current?.removeAttribute("data-busy");
      pressed.current?.removeAttribute("aria-busy");
      pressed.current = null;
      setStartedAt(null);
    };
    const onSubmit = (event: Event) => {
      const form = event.target as HTMLFormElement | null;
      // Search boxes and filters that only change the address are not "work".
      if (!form || form.method?.toLowerCase() === "get" || form.dataset.quiet !== undefined) return;
      finish();
      const submitter = (event as SubmitEvent).submitter;
      if (submitter instanceof HTMLElement) {
        pressed.current = submitter;
        submitter.setAttribute("data-busy", "");
        submitter.setAttribute("aria-busy", "true");
      }
      setStartedAt(hereRef.current);
      const began = Date.now();
      // Some actions update the page in place without changing the address:
      // the first change to the page after a moment means the answer is in.
      const observer = new MutationObserver(() => {
        if (Date.now() - began < 600) return;
        observer.disconnect();
        timers.current.push(window.setTimeout(finish, 250));
      });
      observer.observe(document.querySelector("main") ?? document.body, { childList: true, subtree: true, characterData: true });
      // Never leave it on for ever.
      timers.current.push(
        window.setTimeout(() => {
          observer.disconnect();
          finish();
        }, 5 * 60_000),
      );
    };
    document.addEventListener("submit", onSubmit);
    return () => document.removeEventListener("submit", onSubmit);
  }, []);

  if (startedAt === null || startedAt !== here) return null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-50">
      <div className="busy-bar h-1 w-full bg-accent" />
      <p className="mx-auto mt-2 w-fit rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-medium shadow">
        Working on it… this can take a moment.
      </p>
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
