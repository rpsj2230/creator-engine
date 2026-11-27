"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { COLLAB_LINK_ACTION, parseInviteLinks } from "@/lib/social/collab-invite-core";
import { COLLAB_DONE_ACTION, COLLAB_REOPEN_ACTION } from "@/lib/social/collab-todo";

// YouTube Collab invites sent by WhatsApp: the owner pastes each video's
// invite link, copies one message with all of them, and marks them sent.

export type CollabResult = { ok: boolean; message: string; links?: string[] };

const VIDEO = /^[\w-]{6,20}$/;
const UUID = /^[0-9a-f-]{36}$/i;

async function ownerCtx() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return null;
  return { brand, supabase: await createClient(), user: await getUser() };
}

// Saves (or replaces, or clears with an empty box) a video's invite links.
export async function saveCollabLinks(videoId: string, contentId: string, text: string): Promise<CollabResult> {
  if (!VIDEO.test(videoId) || !UUID.test(contentId)) return { ok: false, message: "That video was not found." };
  const ctx = await ownerCtx();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const trimmed = text.trim();
  const parsed = trimmed ? parseInviteLinks(trimmed) : { links: [] as string[], problem: null };
  if (parsed.problem) return { ok: false, message: parsed.problem };
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: ctx.user.id, actor_type: "user", action: COLLAB_LINK_ACTION, entity_type: "content_item", entity_id: contentId, details: { videoId, links: parsed.links } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/needs-me");
  if (parsed.links.length === 0) return { ok: true, message: "Invite link removed.", links: [] };
  return { ok: true, message: `Invite link saved${parsed.links.length > 1 ? ` (${parsed.links.length} links)` : ""}. It is in the message to send.`, links: parsed.links };
}

// The invites were sent: those videos leave the checklist.
export async function markCollabInvitesSent(videoIds: string[]): Promise<CollabResult> {
  const ids = [...new Set(videoIds.filter((v) => VIDEO.test(v)))].slice(0, 100);
  if (ids.length === 0) return { ok: false, message: "Nothing to mark." };
  const ctx = await ownerCtx();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { error } = await ctx.supabase
    .from("audit_logs")
    .insert(ids.map((videoId) => ({ brand_id: ctx.brand.id, actor_id: ctx.user.id, actor_type: "user", action: COLLAB_DONE_ACTION, entity_type: "brand", entity_id: ctx.brand.id, details: { videoId, via: "whatsapp" } })));
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: `${ids.length} invite${ids.length === 1 ? "" : "s"} marked as sent. Their name shows on each video once they accept.` };
}

// A video ticked off earlier goes back on the list, to paste and send its invite link.
export async function reopenCollab(videoId: string): Promise<CollabResult> {
  if (!VIDEO.test(videoId)) return { ok: false, message: "That video was not found." };
  const ctx = await ownerCtx();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: ctx.user.id, actor_type: "user", action: COLLAB_REOPEN_ACTION, entity_type: "brand", entity_id: ctx.brand.id, details: { videoId } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "Back on the list: paste its invite link there." };
}
