"use client";

import { useEffect } from "react";

// Once a result message is on screen, its text is taken out of the address.
// The message stays visible; the address goes back to the plain page. That way
// pressing the same button again produces a fresh change of address (which is
// how the page knows the work has finished), and reloading or sharing the page
// does not replay an old message.
export function FlashCleaner() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("notice") && !url.searchParams.has("error")) return;
    url.searchParams.delete("notice");
    url.searchParams.delete("error");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return null;
}
