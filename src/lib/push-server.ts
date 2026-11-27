import "server-only";
import { createECDH, hkdfSync } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ALERT_FILTER } from "./alerts";
import { activeSubscriptions, PUSH_SENT_ACTION, PUSH_SUB_ACTION, pushPayload } from "./push-core";

// The app's push keys (VAPID). Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to
// use your own; otherwise they are derived from the server's CRON_SECRET, so
// there is nothing to set up (changing that secret means turning alerts on
// again on each device).
let memo: { publicKey: string; privateKey: string } | null = null;
export function vapidKeys(): { publicKey: string; privateKey: string } | null {
  if (memo) return memo;
  const own = { publicKey: process.env.VAPID_PUBLIC_KEY?.trim() ?? "", privateKey: process.env.VAPID_PRIVATE_KEY?.trim() ?? "" };
  if (own.publicKey && own.privateKey) return (memo = own);
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < 16) return null;
  for (let n = 0; n < 4; n += 1) {
    try {
      const priv = Buffer.from(hkdfSync("sha256", secret, "web-push", `social-media/vapid/v1/${n}`, 32));
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(priv);
      return (memo = { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: priv.toString("base64url") });
    } catch {
      // Out of the curve's range (almost never): the next one.
    }
  }
  return null;
}

// Who the push services may contact about these messages: the app's address.
const subject = () => {
  const url = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (/^https:\/\//.test(url)) return url;
  // Vercel's own name for the production address (the custom domain when there is one).
  const host = (process.env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();
  return host ? `https://${host}` : "mailto:admin@example.com";
};

async function subscriptionsOf(admin: SupabaseClient, brandId: string) {
  const { data } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", PUSH_SUB_ACTION).order("id", { ascending: false }).limit(200);
  return activeSubscriptions((data ?? []) as { details: unknown }[]);
}

// Sends one message to every device of the brand; a device that no longer
// accepts (unsubscribed, browser data cleared) is removed.
export async function sendPush(admin: SupabaseClient, brandId: string, payload: { title: string; body: string; url: string; count: number }): Promise<number> {
  const keys = vapidKeys();
  if (!keys) return 0;
  const subs = await subscriptionsOf(admin, brandId);
  if (subs.length === 0) return 0;
  const webpush = (await import("web-push")).default;
  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(payload), { vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 86_400, urgency: "high" });
      sent += 1;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: PUSH_SUB_ACTION, entity_type: "device", details: { endpoint: sub.endpoint, removed: true } });
      else console.error(`push: ${status ?? ""} ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return sent;
}

// The alerts raised since the last push, sent as one message per device,
// with the number of unread alerts for the app's icon. Run by the worker.
export async function pushNewAlerts(admin: SupabaseClient): Promise<number> {
  if (!vapidKeys()) return 0;
  const { data: brands } = await admin.from("brands").select("id");
  let pushed = 0;
  for (const brand of (brands ?? []) as { id: string }[]) {
    const { data: last } = await admin.from("audit_logs").select("created_at").eq("brand_id", brand.id).eq("action", PUSH_SENT_ACTION).order("id", { ascending: false }).limit(1);
    const since = (last?.[0] as { created_at?: string } | undefined)?.created_at ?? new Date(Date.now() - 3_600_000).toISOString();
    const { data: fresh } = await admin.from("notifications").select("title, body, link, created_at").eq("brand_id", brand.id).is("read_at", null).gt("created_at", since).or(ALERT_FILTER).order("created_at", { ascending: false }).limit(20);
    const list = (fresh ?? []) as { title: string; body: string | null; link: string | null; created_at: string }[];
    if (list.length === 0) continue;
    const { count } = await admin.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER);
    const sent = await sendPush(admin, brand.id, pushPayload(list, count ?? list.length));
    await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: PUSH_SENT_ACTION, entity_type: "brand", entity_id: brand.id, details: { alerts: list.length, devices: sent } });
    pushed += sent;
  }
  return pushed;
}
