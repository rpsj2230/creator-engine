"use server";

import { revalidatePath } from "next/cache";
import { getActiveBrand } from "@/lib/brand";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// Campaigns → Suggest with ChatGPT: the app writes the request (the brand's
// memory, research, what has been made, the pillars' balance, the concepts to
// explain, upcoming festivals); ChatGPT answers with campaign suggestions;
// pasted back, they wait beside the AI's suggestions and, once accepted,
// their posts are written with ChatGPT too. No AI runs in the app.

export async function makeSuggestionsPrompt(direction: string): Promise<{ ok: boolean; message: string; prompt?: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  if (!adminConfigured()) return { ok: false, message: "The app's database key is missing (SUPABASE_SECRET_KEY)." };
  const admin = createAdminClient();
  const [{ gatherContext }, { loadBrandContext }, { compactContext }, { chatStrategyPrompt }] = await Promise.all([
    import("@/lib/campaigns/proposals"),
    import("@/lib/ai/context"),
    import("@/lib/ai/compact"),
    import("@/lib/campaigns/strategy"),
  ]);
  const ctx = await gatherContext(admin, brand.id, undefined, { historyLimit: 300 });
  const wanted = String(direction ?? "").replace(/\s+/g, " ").trim().slice(0, 1500);
  if (wanted) ctx.direction = wanted;
  let brandText = "";
  try {
    brandText = compactContext((await loadBrandContext(admin, brand.id, true, wanted || ctx.pillars.map((p) => p.name).join(", "))).text, 14_000);
  } catch {
    brandText = ctx.constitutionSummary;
  }
  return {
    ok: true,
    message: "Prompt ready: press Copy the prompt, paste it into a new chat in ChatGPT (with web search on, if you have it), then paste its whole reply below.",
    prompt: chatStrategyPrompt(ctx, brandText),
  };
}

export async function importChatSuggestions(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  if (!adminConfigured()) return { ok: false, message: "The app's database key is missing (SUPABASE_SECRET_KEY)." };
  const text = String(formData.get("answers") ?? "").slice(0, 200_000);
  if (text.trim().length < 20) return { ok: false, message: "Paste ChatGPT's reply first." };
  const admin = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  // What reading the reply needs: the pillars (by name) and the media ids it may name.
  const [{ data: pillars }, { data: media }] = await Promise.all([
    admin.from("content_pillars").select("id, name, target_share, parent_id").eq("brand_id", brand.id).eq("status", "approved"),
    admin.from("media_assets").select("id, kind, title").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(120),
  ]);
  const { parseProposals } = await import("@/lib/campaigns/strategy");
  const { extractJson } = await import("@/lib/content/quality");
  const proposals = parseProposals(
    text,
    {
      brandName: brand.name,
      today,
      // Any dates from today on are kept as ChatGPT gave them.
      direction: "owner's request",
      constitutionSummary: "",
      pillars: ((pillars ?? []) as { id: string; name: string; target_share: number; parent_id: string | null }[]).map((p) => ({ id: p.id, name: p.name, share: Number(p.target_share), parentName: null })),
      research: [],
      history: [],
      campaigns: [],
      media: ((media ?? []) as { id: string; kind: string; title: string | null }[]).map((m) => ({ id: m.id, kind: m.kind, title: m.title ?? "", description: null, tags: [] })),
    },
    extractJson,
  );
  if (proposals.length === 0) return { ok: false, message: 'No suggestions were found in that text. Paste ChatGPT\'s whole reply, starting with {"campaigns".' };
  const { error } = await admin.from("campaign_proposals").insert(proposals.map((p) => ({ brand_id: brand.id, status: "proposed", payload: { ...p, writing: "chat" } })));
  if (error) return { ok: false, message: error.message };
  revalidatePath("/campaigns");
  const ideas = proposals.reduce((n, p) => n + p.ideaTitles.length, 0);
  return { ok: true, message: `${proposals.length} suggestion${proposals.length === 1 ? "" : "s"} saved (${ideas} ideas), marked ChatGPT. Accept one to create its campaign; its posts are then written with ChatGPT.` };
}
