import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Changes the owner asks for at step 2 (Ready to schedule), after they have
// already approved the script. The post is rewritten with their note; once
// the changed post passes its reviews it is approved again by itself (the
// owner does not approve the script a second time), its video is remade, and
// it comes back to Ready to schedule to be watched. Kept in the activity log
// against the post: the latest of "asked" and "done" says whether a change
// is still pending (for a few days at most).

export const AMEND_ACTION = "content.amend";
export const AMEND_DONE_ACTION = "content.amend_done";
const PENDING_FOR_MS = 4 * 86_400_000;

export async function pendingAmend(db: SupabaseClient, contentId: string): Promise<boolean> {
  const { data } = await db.from("audit_logs").select("action, created_at").eq("entity_id", contentId).in("action", [AMEND_ACTION, AMEND_DONE_ACTION]).order("id", { ascending: false }).limit(1);
  const last = (data ?? [])[0] as { action: string; created_at: string } | undefined;
  return Boolean(last && last.action === AMEND_ACTION && Date.now() - new Date(last.created_at).getTime() < PENDING_FOR_MS);
}

export async function finishAmend(db: SupabaseClient, brandId: string, contentId: string): Promise<void> {
  await db.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: AMEND_DONE_ACTION, entity_type: "content_item", entity_id: contentId, details: {} });
}
