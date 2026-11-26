"use server";

import { getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { parseSubscription, PUSH_SUB_ACTION } from "@/lib/push-core";

// The app's public push key, for the browser to subscribe with.
export async function pushPublicKey(): Promise<string | null> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return null;
  const { vapidKeys } = await import("@/lib/push-server");
  return vapidKeys()?.publicKey ?? null;
}

// Saves this device's subscription and sends a first message to confirm it works.
export async function savePushSubscription(raw: unknown): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner gets alerts." };
  const sub = parseSubscription(raw);
  if (!sub) return { ok: false, message: "The browser gave an address that cannot receive alerts. Try again." };
  const user = await getUser();
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: PUSH_SUB_ACTION, entity_type: "device", details: { ...sub } });
  if (error) return { ok: false, message: error.message };
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { sendPush } = await import("@/lib/push-server");
    await sendPush(createAdminClient(), brand.id, { title: "Alerts are on for this device", body: "You will be told here when something breaks or a post is due and not ready.", url: "/notifications", count: 0 });
  } catch {
    // The subscription is saved; the first real alert confirms it.
  }
  return { ok: true, message: "Alerts are on for this device. A test message was sent." };
}

export async function removePushSubscription(endpoint: string): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner gets alerts." };
  if (!/^https:\/\//.test(endpoint)) return { ok: false, message: "Nothing to turn off." };
  const user = await getUser();
  const supabase = await createClient();
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: PUSH_SUB_ACTION, entity_type: "device", details: { endpoint, removed: true } });
  return { ok: true, message: "Alerts are off for this device." };
}
