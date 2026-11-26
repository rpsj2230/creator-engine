// Web push for alerts: what is sent to the owner's devices, and the saved
// subscriptions (one per device and browser, latest record wins). Pure.

export const PUSH_SUB_ACTION = "push.subscription";
export const PUSH_SENT_ACTION = "push.sent";

export type PushSubscriptionJson = { endpoint: string; keys: { p256dh: string; auth: string } };

// A subscription as the browser gives it (subscription.toJSON()), checked:
// an https address of a push service and its two keys.
export function parseSubscription(raw: unknown): PushSubscriptionJson | null {
  const o = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof o.endpoint === "string" ? o.endpoint.trim() : "";
  const p256dh = typeof o.keys?.p256dh === "string" ? o.keys.p256dh : "";
  const auth = typeof o.keys?.auth === "string" ? o.keys.auth : "";
  if (!/^https:\/\/[^\s]{8,2000}$/.test(endpoint)) return null;
  if (!/^[A-Za-z0-9_-]{40,200}={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,64}={0,2}$/.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

// The devices still subscribed: newest record per address; removed ones left out.
export function activeSubscriptions(rows: { details: unknown }[]): PushSubscriptionJson[] {
  const seen = new Set<string>();
  const out: PushSubscriptionJson[] = [];
  for (const row of rows) {
    const d = (row.details ?? {}) as { endpoint?: unknown; removed?: unknown };
    const endpoint = typeof d.endpoint === "string" ? d.endpoint : "";
    if (!endpoint || seen.has(endpoint)) continue;
    seen.add(endpoint);
    if (d.removed === true) continue;
    const sub = parseSubscription(d);
    if (sub) out.push(sub);
  }
  return out;
}

// One message for the new alerts: the newest one's words when it is alone,
// else how many, with the newest first. `count` is every unread alert (the
// number shown on the app's icon).
export function pushPayload(fresh: { title: string; body: string | null; link: string | null }[], count: number): { title: string; body: string; url: string; count: number } {
  const first = fresh[0];
  if (fresh.length === 1) return { title: first.title.slice(0, 120), body: (first.body ?? "").slice(0, 240), url: first.link || "/notifications", count };
  return { title: `${fresh.length} new alerts`, body: fresh.slice(0, 3).map((a) => a.title).join(" · ").slice(0, 240), url: "/notifications", count };
}
