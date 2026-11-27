"use client";

import { useEffect } from "react";

// The number on the installed app's icon (Chrome on Windows and Mac): the
// unread alerts. Cleared when there are none. Browsers without app badges
// (or the app opened as a plain tab) simply ignore it.
export function AppBadge({ count }: { count: number }) {
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    try {
      if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined);
      else void nav.clearAppBadge?.().catch(() => undefined);
    } catch {
      // Not supported here.
    }
  }, [count]);
  return null;
}
