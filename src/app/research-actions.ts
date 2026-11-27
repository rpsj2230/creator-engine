"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { collectForBrand } from "@/lib/research/collect";
import { assertPublicFeedUrl, fetchFeed, googleNewsFeedUrl } from "@/lib/research/feed";

const PATH = "/brain/research";

// Forms send back the page they came from, so a campaign's research returns to that campaign.
function backTo(value: FormDataEntryValue | null): string {
  const s = typeof value === "string" ? value : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : PATH;
}

function goTo(back: string, kind: "error" | "notice", message: string): never {
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}${kind}=${encodeURIComponent(message)}`);
}

async function editorContext(back: string) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) goTo(back, "error", "You do not have permission to edit this brand.");
  return { brand, user: await getUser(), supabase: await createClient() };
}

const optionalUuid = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().uuid().nullable());

// A source belongs to a campaign when campaign_id is set, otherwise to the brand's shared pool.
export async function addSource(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, supabase } = await editorContext(back);
  const kind = formData.get("kind") === "news" ? "news" : "feed";
  const pillar = optionalUuid.safeParse(formData.get("pillar_id"));
  const campaign = optionalUuid.safeParse(formData.get("campaign_id"));
  if (!pillar.success || !campaign.success) goTo(back, "error", "Choose valid options.");
  if (campaign.data) {
    const { data } = await supabase.from("campaigns").select("id").eq("id", campaign.data).eq("brand_id", brand.id).maybeSingle();
    if (!data) goTo(back, "error", "That campaign was not found.");
  }

  let name = String(formData.get("name") ?? "").trim();
  let url: string;
  if (kind === "news") {
    const query = String(formData.get("query") ?? "").trim();
    if (query.length < 2) goTo(back, "error", "Enter a topic to follow.");
    const country = formData.get("country") === "SG" ? "SG" : "IN";
    url = googleNewsFeedUrl(query, country);
    name ||= `News: ${query} (${country === "SG" ? "Singapore" : "India"})`;
  } else {
    url = String(formData.get("url") ?? "").trim();
    if (!name) goTo(back, "error", "Give the source a name.");
  }

  try {
    assertPublicFeedUrl(url);
    await fetchFeed(url);
  } catch (error) {
    goTo(back, "error", error instanceof Error ? error.message : "The feed could not be read.");
  }

  const { error } = await supabase.from("research_sources").insert({
    brand_id: brand.id,
    pillar_id: pillar.success ? pillar.data : null,
    campaign_id: campaign.success ? campaign.data : null,
    name: name.slice(0, 120),
    url,
  });
  if (error) goTo(back, "error", error.code === "23505" ? "This source is already added." : error.message);
  revalidatePath(PATH);
  revalidatePath("/campaigns");
  goTo(back, "notice", "Source added. Use Collect now to fetch its items.");
}

export async function toggleSource(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, supabase } = await editorContext(back);
  const { error } = await supabase
    .from("research_sources")
    .update({ enabled: formData.get("enabled") === "true" })
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id);
  if (error) goTo(back, "error", error.message);
  revalidatePath(PATH);
  goTo(back, "notice", "Source updated.");
}

export async function deleteSource(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, supabase } = await editorContext(back);
  const { error } = await supabase.from("research_sources").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) goTo(back, "error", error.message);
  revalidatePath(PATH);
  goTo(back, "notice", "Source and its collected items removed.");
}

export async function collectNow(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, supabase } = await editorContext(back);
  let result;
  try {
    result = await collectForBrand(supabase, brand.id);
  } catch (error) {
    goTo(back, "error", error instanceof Error ? error.message : "Collection failed.");
  }
  revalidatePath(PATH);
  if (result.sources === 0) goTo(back, "error", "Add a source first.");
  goTo(back, "notice", `Collected ${result.added} new item${result.added === 1 ? "" : "s"} from ${result.sources - result.failed} of ${result.sources} sources.`);
}

// Saving an item as an idea keeps its campaign (from the source it came from).
export async function saveItemAsIdea(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, user, supabase } = await editorContext(back);
  const { data: item, error } = await supabase
    .from("research_items")
    .select("id, title, url, source_id, research_sources(pillar_id, campaign_id)")
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id)
    .single();
  if (error || !item) goTo(back, "error", error?.message ?? "Item not found.");
  const source = (Array.isArray(item.research_sources) ? item.research_sources[0] : item.research_sources) as
    | { pillar_id: string | null; campaign_id: string | null }
    | null;
  const { error: insertError } = await supabase.from("ideas").insert({
    brand_id: brand.id,
    campaign_id: source?.campaign_id ?? null,
    pillar_id: source?.pillar_id ?? null,
    research_item_id: item.id,
    title: item.title,
    origin: "research",
    source_url: item.url,
    created_by: user.id,
  });
  if (insertError) goTo(back, "error", insertError.message);
  await supabase.from("research_items").update({ dismissed: true }).eq("id", item.id);
  revalidatePath(PATH);
  goTo(back, "notice", "Saved to the idea library.");
}

export async function dismissItem(formData: FormData) {
  const back = backTo(formData.get("back"));
  const { brand, supabase } = await editorContext(back);
  await supabase.from("research_items").update({ dismissed: true }).eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  revalidatePath(PATH);
  goTo(back, "notice", "Dismissed.");
}

const ideaInput = z.object({
  title: z.string().trim().min(5, "Describe the idea in a few words.").max(200),
  angle: z.string().trim().max(1000).optional(),
});

export async function addIdea(formData: FormData) {
  const back = backTo(formData.get("back"));
  const parsed = ideaInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) goTo(back, "error", parsed.error.issues[0].message);
  const pillar = optionalUuid.safeParse(formData.get("pillar_id"));
  const campaign = optionalUuid.safeParse(formData.get("campaign_id"));
  if (!pillar.success || !campaign.success) goTo(back, "error", "Choose valid options.");
  const { brand, user, supabase } = await editorContext(back);
  const { error } = await supabase.from("ideas").insert({
    brand_id: brand.id,
    campaign_id: campaign.success ? campaign.data : null,
    pillar_id: pillar.success ? pillar.data : null,
    title: parsed.data.title,
    angle: parsed.data.angle || null,
    origin: "owner",
    created_by: user.id,
  });
  if (error) goTo(back, "error", error.message);
  revalidatePath(PATH);
  goTo(back, "notice", "Idea added.");
}

export async function setIdeaStatus(formData: FormData) {
  const back = backTo(formData.get("back"));
  const status = z.enum(["new", "shortlisted", "rejected"]).safeParse(formData.get("status"));
  if (!status.success) goTo(back, "error", "Unknown status.");
  const { brand, supabase } = await editorContext(back);
  const { error } = await supabase.from("ideas").update({ status: status.data }).eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) goTo(back, "error", error.message);
  revalidatePath(PATH);
  goTo(back, "notice", "Idea updated.");
}
