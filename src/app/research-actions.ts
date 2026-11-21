"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { collectForBrand } from "@/lib/research/collect";
import { assertPublicFeedUrl, fetchFeed, googleNewsFeedUrl } from "@/lib/research/feed";

const PATH = "/research";
function fail(message: string): never {
  redirect(`${PATH}?error=${encodeURIComponent(message)}`);
}
function done(message: string): never {
  redirect(`${PATH}?notice=${encodeURIComponent(message)}`);
}

async function editorContext() {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail("You do not have permission to edit this brand.");
  return { brand, user: await getUser(), supabase: await createClient() };
}

const pillarId = z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable());

export async function addSource(formData: FormData) {
  const { brand, supabase } = await editorContext();
  const kind = formData.get("kind") === "news" ? "news" : "feed";
  const pillar = pillarId.safeParse(formData.get("pillar_id"));
  if (!pillar.success) fail("Choose a valid pillar.");

  let name = String(formData.get("name") ?? "").trim();
  let url: string;
  if (kind === "news") {
    const query = String(formData.get("query") ?? "").trim();
    if (query.length < 2) fail("Enter a topic to follow.");
    const country = formData.get("country") === "SG" ? "SG" : "IN";
    url = googleNewsFeedUrl(query, country);
    name ||= `News: ${query} (${country === "SG" ? "Singapore" : "India"})`;
  } else {
    url = String(formData.get("url") ?? "").trim();
    if (!name) fail("Give the source a name.");
  }

  // Read the feed once before saving so a wrong address is caught now.
  try {
    assertPublicFeedUrl(url);
    await fetchFeed(url);
  } catch (error) {
    fail(error instanceof Error ? error.message : "The feed could not be read.");
  }

  const { error } = await supabase.from("research_sources").insert({ brand_id: brand.id, pillar_id: pillar.data, name: name.slice(0, 120), url });
  if (error) fail(error.code === "23505" ? "This source is already added." : error.message);
  revalidatePath(PATH);
  done("Source added. Use Collect now to fetch its items.");
}

export async function toggleSource(formData: FormData) {
  const { brand, supabase } = await editorContext();
  const { error } = await supabase
    .from("research_sources")
    .update({ enabled: formData.get("enabled") === "true" })
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id);
  if (error) fail(error.message);
  revalidatePath(PATH);
  redirect(PATH);
}

export async function deleteSource(formData: FormData) {
  const { brand, supabase } = await editorContext();
  const { error } = await supabase.from("research_sources").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) fail(error.message);
  revalidatePath(PATH);
  done("Source and its collected items removed.");
}

export async function collectNow() {
  const { brand, supabase } = await editorContext();
  let result;
  try {
    result = await collectForBrand(supabase, brand.id);
  } catch (error) {
    fail(error instanceof Error ? error.message : "Collection failed.");
  }
  revalidatePath(PATH);
  if (result.sources === 0) fail("Add a source first.");
  done(`Collected ${result.added} new item${result.added === 1 ? "" : "s"} from ${result.sources - result.failed} of ${result.sources} sources.`);
}

export async function saveItemAsIdea(formData: FormData) {
  const { brand, user, supabase } = await editorContext();
  const { data: item, error } = await supabase
    .from("research_items")
    .select("id, title, url, source_id, research_sources(pillar_id)")
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id)
    .single();
  if (error || !item) fail(error?.message ?? "Item not found.");
  const source = Array.isArray(item.research_sources) ? item.research_sources[0] : item.research_sources;
  const { error: insertError } = await supabase.from("ideas").insert({
    brand_id: brand.id,
    pillar_id: (source as { pillar_id: string | null } | null)?.pillar_id ?? null,
    research_item_id: item.id,
    title: item.title,
    origin: "research",
    source_url: item.url,
    created_by: user.id,
  });
  if (insertError) fail(insertError.message);
  await supabase.from("research_items").update({ dismissed: true }).eq("id", item.id);
  revalidatePath(PATH);
  done("Saved to the idea library.");
}

export async function dismissItem(formData: FormData) {
  const { brand, supabase } = await editorContext();
  await supabase.from("research_items").update({ dismissed: true }).eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  revalidatePath(PATH);
  redirect(PATH);
}

const ideaInput = z.object({
  title: z.string().trim().min(5, "Describe the idea in a few words.").max(200),
  angle: z.string().trim().max(1000).optional(),
});

export async function addIdea(formData: FormData) {
  const parsed = ideaInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail(parsed.error.issues[0].message);
  const pillar = pillarId.safeParse(formData.get("pillar_id"));
  if (!pillar.success) fail("Choose a valid pillar.");
  const { brand, user, supabase } = await editorContext();
  const { error } = await supabase.from("ideas").insert({
    brand_id: brand.id,
    pillar_id: pillar.data,
    title: parsed.data.title,
    angle: parsed.data.angle || null,
    origin: "owner",
    created_by: user.id,
  });
  if (error) fail(error.message);
  revalidatePath(PATH);
  done("Idea added.");
}

export async function setIdeaStatus(formData: FormData) {
  const status = z.enum(["new", "shortlisted", "rejected"]).safeParse(formData.get("status"));
  if (!status.success) fail("Unknown status.");
  const { brand, supabase } = await editorContext();
  const { error } = await supabase.from("ideas").update({ status: status.data }).eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) fail(error.message);
  revalidatePath(PATH);
  redirect(PATH);
}
