"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// While it is on the page, the page re-reads its data every few seconds, so
// work finishing in the background shows up without pressing anything.
export function AutoRefresh({ seconds = 8 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
