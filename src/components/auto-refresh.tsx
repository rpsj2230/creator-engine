"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshDelays } from "@/lib/refresh-core";

// In the CPU guard's slow mode (the banner at the top says so) pages do not
// re-read themselves: each re-read uses Vercel's computing allowance.
const slowMode = (): boolean => Number(document.querySelector("[data-cpu-stage]")?.getAttribute("data-cpu-stage") ?? 0) >= 2;

// While it is on the page, the page re-reads its data, so work finishing in
// the background shows up without pressing anything. Each re-read draws the
// page on the server, so it slows down (every few seconds at first, then up
// to once a minute) and stops after a while, with a button to look again: a
// tab left open no longer reloads all day (refresh-core.ts).
export function AutoRefresh({ seconds = 8 }: { seconds?: number }) {
  const router = useRouter();
  const [stopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (stopped) return;
    const delays = refreshDelays(seconds);
    let i = 0;
    let timer = 0;
    const next = () => {
      if (i >= delays.length || slowMode()) {
        setStopped(true);
        return;
      }
      timer = window.setTimeout(() => {
        i += 1;
        if (document.visibilityState === "visible") router.refresh();
        next();
      }, delays[i] * 1000);
    };
    next();
    return () => window.clearTimeout(timer);
  }, [router, seconds, stopped, round]);
  if (!stopped) return null;
  return (
    <button
      type="button"
      className="btn-secondary ml-auto min-h-8 shrink-0 px-2.5 text-xs"
      onClick={() => {
        router.refresh();
        setStopped(false);
        setRound((r) => r + 1);
      }}
    >
      Check again
    </button>
  );
}
