import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runAgent } from "@/lib/ai/gateway";
import { readPublicSite } from "@/lib/public-site";
import { readCoverSettings } from "./cover-data";
import { coverText } from "./covers";
import { parseIdentity, voiceBrief } from "./identity";
import { distinctTopics, EMPTY_PROFILES, parseProfileReply, parseProfiles, profilePrompt, settleProfiles, templateProfiles, type ProfileFacts, type ProfileTexts } from "./profiles";

// The profile texts are kept as one row of the audit log per brand, with who
// wrote them last, and replaced when they are saved.
const ACTION = "brand.profiles";

export type StoredProfiles = { texts: ProfileTexts; by: "kit" | "writer" | "owner"; at: string; model?: string | null };

export async function readProfiles(admin: SupabaseClient, brandId: string): Promise<StoredProfiles | null> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", ACTION).eq("brand_id", brandId).order("id", { ascending: true }).limit(1);
  const details = (data?.[0] as { details?: { texts?: unknown; by?: unknown; at?: unknown; model?: unknown } } | undefined)?.details;
  if (!details || typeof details.at !== "string") return null;
  return { texts: parseProfiles(details.texts), by: details.by === "writer" || details.by === "owner" ? details.by : "kit", at: details.at, model: typeof details.model === "string" ? details.model : null };
}

export async function saveProfileTexts(admin: SupabaseClient, brandId: string, stored: Omit<StoredProfiles, "at">, userId: string | null): Promise<void> {
  const details = { ...stored, at: new Date().toISOString() };
  const { data } = await admin.from("audit_logs").select("id").eq("action", ACTION).eq("brand_id", brandId).order("id", { ascending: true }).limit(1);
  const row = data?.[0] as { id: number } | undefined;
  if (row) await admin.from("audit_logs").update({ details, actor_id: userId }).eq("id", row.id);
  else await admin.from("audit_logs").insert({ brand_id: brandId, actor_id: userId, actor_type: userId ? "user" : "system", action: ACTION, entity_type: "brand", entity_id: brandId, details });
}

const LINK_LABEL: Record<string, string> = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", whatsapp: "WhatsApp", website: "Website" };

// Everything the texts are written from: the Brand Kit, the pillars, the
// words chosen for the covers, and the public contact address.
export async function profileFacts(db: SupabaseClient, admin: SupabaseClient, brand: { id: string; name: string }): Promise<{ facts: ProfileFacts; brandVoice: string }> {
  const [{ data: kit }, { data: pillars }, covers, site] = await Promise.all([
    db.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    db.from("content_pillars").select("name, target_share, sort_order, parent_id").eq("brand_id", brand.id).order("target_share", { ascending: false }).order("sort_order", { ascending: true }).limit(40),
    readCoverSettings(admin, brand.id),
    readPublicSite(admin),
  ]);
  const k = (kit ?? {}) as { tagline?: string | null; handle?: string | null; identity?: unknown };
  const identity = parseIdentity(k.identity);
  const rows = (pillars ?? []) as { name: string; parent_id: string | null }[];
  const ordered = [...rows.filter((p) => !p.parent_id), ...rows.filter((p) => p.parent_id)].map((p) => p.name);
  // The same line, topics and note as on the covers, so the brand says one thing everywhere.
  const cover = coverText(covers, { name: brand.name, tagline: k.tagline, handle: k.handle, mission: identity.mission, pillars: ordered });
  const links = Object.entries(identity.profiles)
    .filter(([, url]) => url.trim())
    .map(([key, url]) => ({ label: LINK_LABEL[key] ?? key, url: url.trim() }));
  const facts: ProfileFacts = {
    name: brand.name,
    tagline: covers.line || (k.tagline ?? "").trim() || cover.line,
    mission: identity.mission,
    audience: identity.audience,
    // Up to eight, so the writer has the brand's real subjects to choose from
    // and no reason to add its own; the assembled texts list the first four.
    topics: distinctTopics([...cover.topics, ...ordered.map((name) => name.replace(/\s*[(:–—|].*$/, "").trim())], 8),
    handle: cover.handle,
    hashtags: identity.brandHashtags,
    links,
    contactEmail: site.contactEmail,
    signOff: identity.signOff,
    copyright: identity.copyrightLine,
    disclaimer: identity.disclaimer,
    cadence: covers.note,
  };
  return { facts, brandVoice: voiceBrief(identity) };
}

// The texts assembled from the Brand Kit, with no AI.
export async function profilesFromKit(db: SupabaseClient, admin: SupabaseClient, brand: { id: string; name: string }): Promise<ProfileTexts> {
  const { facts } = await profileFacts(db, admin, brand);
  return templateProfiles(facts);
}

export type DraftResult = { texts: ProfileTexts; by: "writer" | "kit"; model: string | null; fromWriter: number; note: string };

// Asks the brand's writer to draft the texts. Each field of the draft is
// checked (present, within its limit, no claim the brand did not make); a
// field that fails, and every field when no model answers, comes from the
// texts assembled from the Brand Kit, so there is always a complete set.
export async function draftProfiles(db: SupabaseClient, admin: SupabaseClient, brand: { id: string; name: string }, ownerId: string): Promise<DraftResult> {
  const { facts, brandVoice } = await profileFacts(db, admin, brand);
  const template = templateProfiles(facts);
  try {
    const result = await runAgent({ brandId: brand.id, ownerId, agentKey: "scriptwriter", task: "profile_texts", maxTokens: 2400, budgetMs: 240_000, input: profilePrompt(facts, brandVoice) });
    if (!result.ok) return { texts: template, by: "kit", model: null, fromWriter: 0, note: `No AI model answered (${result.detail.slice(0, 140)}), so the texts were assembled from your Brand Kit.` };
    const settled = settleProfiles(parseProfileReply(result.text), template, facts);
    if (settled.fromWriter === 0) return { texts: template, by: "kit", model: null, fromWriter: 0, note: "The writer's reply could not be used, so the texts were assembled from your Brand Kit." };
    const total = Object.keys(EMPTY_PROFILES).length;
    const why = settled.refused.length > 0 ? ` Refused: ${settled.refused.slice(0, 4).join("; ")}${settled.refused.length > 4 ? "; and others" : ""}.` : "";
    return { texts: settled.texts, by: "writer", model: result.model, fromWriter: settled.fromWriter, note: settled.fromWriter < total ? `${settled.fromWriter} of ${total} texts are the writer's; the others did not pass the checks and were assembled from your Brand Kit.${why}` : "" };
  } catch (error) {
    return { texts: template, by: "kit", model: null, fromWriter: 0, note: `The writer could not be asked (${error instanceof Error ? error.message.slice(0, 120) : "unknown error"}), so the texts were assembled from your Brand Kit.` };
  }
}
