import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice } from "@/lib/media/builtin-voices";
import { PLATFORM_LABEL, isSocialPlatform } from "@/lib/social/core";
import { knowledgeSeed, seedTag, type SeedFacts } from "./seed";

// Gathers what the owner has already told the system and adds it to the
// Personal Knowledge library as items awaiting confirmation. An item added
// before (by its tag) is never added twice, and nothing the owner wrote is
// changed.
export async function seedKnowledge(admin: SupabaseClient, brand: { id: string; name: string }): Promise<{ added: string[]; existing: number }> {
  const [{ data: brandRow }, { data: kit }, { data: pillars }, { data: conns }, { data: present }] = await Promise.all([
    admin.from("brands").select("name, languages, timezone").eq("id", brand.id).maybeSingle(),
    admin.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    admin.from("content_pillars").select("name, parent_id, status, sort_order").eq("brand_id", brand.id).order("sort_order"),
    admin.from("social_connections").select("platform, account_name, enabled").eq("brand_id", brand.id),
    admin.from("personal_knowledge").select("tags").eq("brand_id", brand.id),
  ]);
  const k = (kit ?? {}) as { tagline?: string | null; handle?: string | null; identity?: unknown };
  const identity = parseIdentity(k.identity);
  const rows = (pillars ?? []) as { name: string; parent_id: string | null; status?: string }[];
  const approved = rows.filter((p) => !p.status || p.status === "approved");
  const b = (brandRow ?? {}) as { name?: string; languages?: string[] | null; timezone?: string | null };
  const channels = ((conns ?? []) as { platform: string; account_name: string | null; enabled: boolean }[])
    .filter((c) => c.enabled && isSocialPlatform(c.platform))
    .map((c) => `${PLATFORM_LABEL[c.platform as keyof typeof PLATFORM_LABEL]}${c.account_name ? ` (${c.account_name})` : ""}`);

  const facts: SeedFacts = {
    brandName: b.name ?? brand.name,
    tagline: (k.tagline ?? "").trim(),
    handle: (k.handle ?? "").trim(),
    mission: identity.mission,
    audience: identity.audience,
    pillars: [...approved.filter((p) => !p.parent_id), ...approved.filter((p) => p.parent_id)].map((p) => p.name),
    languages: b.languages ?? ["en"],
    timezone: b.timezone ?? "",
    toneWords: identity.toneWords,
    preferredWords: identity.preferredWords,
    avoidWords: identity.avoidWords,
    disclaimer: identity.disclaimer,
    signOff: identity.signOff,
    voiceEnglish: `the voice “${builtInVoice(identity.builtInVoice, "English").label}”`,
    voiceHindi: `the voice “${builtInVoice(identity.builtInVoiceHindi, "Hindi").label}”`,
    channels,
  };
  const have = new Set(((present ?? []) as { tags: string[] | null }[]).flatMap((row) => row.tags ?? []));
  const entries = knowledgeSeed(facts).filter((entry) => !have.has(seedTag(entry.key)));
  if (entries.length > 0) {
    const { error } = await admin.from("personal_knowledge").insert(
      entries.map((entry) => ({
        brand_id: brand.id,
        kind: entry.kind,
        title: entry.title,
        body: entry.body,
        tags: [seedTag(entry.key)],
        // Drafted from the owner's own words; the owner confirms it.
        provenance: "recommendation_pending",
        verified: false,
      })),
    );
    if (error) throw new Error(error.message);
  }
  return { added: entries.map((entry) => entry.title), existing: have.size };
}
