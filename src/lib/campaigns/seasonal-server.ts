import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { datedEvents, FESTIVAL_FEEDS, parseIcs, type FeedEvent } from "./festival-feed";
import { planEvents, type PlanEvent } from "./seasonal";

// The coming festivals and events with this year's dates, read from the
// public holiday calendars (kept a day by the app; nothing to update by hand
// as the years go by). If the calendars cannot be read, the built-in list.
export async function liveEvents(db: SupabaseClient, brandId: string, today: string, days = 75): Promise<{ events: PlanEvent[]; fromCalendars: boolean }> {
  const { data: kit } = await db.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const { parseIdentity } = await import("@/lib/brand-kit/identity");
  const blocked = parseIdentity((kit as { identity?: unknown } | null)?.identity).blockedVisuals;
  const all: FeedEvent[] = [];
  let read = 0;
  await Promise.all(
    FESTIVAL_FEEDS.map(async (feed) => {
      try {
        const res = await fetch(feed.url, { signal: AbortSignal.timeout(10_000), next: { revalidate: 86_400 } } as RequestInit);
        if (!res.ok) return;
        const events = parseIcs(await res.text(), feed.id);
        if (events.length > 0) {
          read += 1;
          all.push(...events);
        }
      } catch {
        // That calendar is skipped; the others and the built-in list remain.
      }
    }),
  );
  const fromCalendars = read > 0;
  return { events: planEvents(today, days, fromCalendars ? datedEvents(all, today, days, blocked) : null), fromCalendars };
}
