import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { runAgent } from "@/lib/ai/gateway";
import { tableReady } from "@/lib/guard";
import { isRetryable, produceContent, type RunAgent } from "./produce";
import { bankLanguage, evergreenBrief, parseTopics, pickTopic, topicPrompt, topUpPlan, type AvailableRef, type PillarRef } from "./evergreen";
import { bestExamples, type PastPost } from "./lessons";
import { loadPlaybook } from "./playbook-load";
import { parseIdentity, voiceBrief } from "@/lib/brand-kit/identity";
import { narratorGender } from "@/lib/media/builtin-voices";

export type TopUpResult = { written: string[]; stopped: string | null };

// Tops up a brand's evergreen bank while AI is available. For each pillar that
// is below its reserve it asks for a timeless topic, writes the post through the
// normal write → automatic checks → independent review loop, and saves it only
// if it passes. It stops quietly as soon as AI is unavailable, and tries again
// on the next run. `max` caps the posts written per run to protect free quota.
// `deadline` is when no new post may be started; `hardStop` is when the job
// itself will be cut off, so a post under way stops revising in time to be saved.
export async function topUpEvergreen(brandId: string, ownerId: string, opts: { max?: number; deadline?: number; hardStop?: number } = {}): Promise<TopUpResult> {
  const admin = createAdminClient();
  if (!(await tableReady(admin, "evergreen_posts"))) return { written: [], stopped: "Run migration 0022 to enable the evergreen bank." };

  const { data: brand } = await admin.from("brands").select("name, primary_language, ai_paused").eq("id", brandId).maybeSingle();
  if (!brand) return { written: [], stopped: "Brand not found." };
  if (brand.ai_paused) return { written: [], stopped: "AI work is paused for this brand." };

  const [{ data: pillarRows }, { data: bankRows }, { data: contentTitles }, { data: approved }] = await Promise.all([
    admin.from("content_pillars").select("id, name").eq("brand_id", brandId).eq("status", "approved").order("sort_order"),
    admin.from("evergreen_posts").select("pillar_id, format, language, title, used_content_id").eq("brand_id", brandId).limit(2000),
    admin.from("content_items").select("title").eq("brand_id", brandId).limit(2000),
    admin
      .from("content_items")
      .select("script, quality_score, approved_at")
      .eq("brand_id", brandId)
      .in("status", ["approved", "published"])
      .neq("script", "")
      .order("approved_at", { ascending: false })
      .limit(12),
  ]);
  const pillars = (pillarRows ?? []) as PillarRef[];
  if (pillars.length === 0) return { written: [], stopped: "Approve at least one content pillar first." };

  const bank = (bankRows ?? []) as (AvailableRef & { title: string; used_content_id: string | null })[];
  const language = bankLanguage(String(brand.primary_language ?? "English"));
  const plan = topUpPlan({ pillars, available: bank.filter((b) => b.used_content_id === null), language, max: opts.max ?? 2 });
  if (plan.length === 0) return { written: [], stopped: null }; // every pillar has its reserve

  // Never repeat a topic the brand already has, in the bank, the calendar or the built-in library.
  const playbook = await loadPlaybook(admin, brandId);
  const { data: kitIdentity } = await admin.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const identity = parseIdentity((kitIdentity as { identity?: unknown } | null)?.identity);
  const existing = [...bank.map((b) => b.title), ...(contentTitles ?? []).map((c) => String(c.title)), ...playbook.library.map((p) => p.title)];
  const examples = bestExamples((approved ?? []) as PastPost[]);
  const run: RunAgent = (request) => runAgent({ brandId, ownerId, ...request });

  const written: string[] = [];
  let stopped: string | null = null;
  for (const slot of plan) {
    if (opts.deadline && Date.now() > opts.deadline) {
      stopped = "Out of time for this run; it continues on the next one.";
      break;
    }
    const ideas = await run({ agentKey: "strategist", task: "evergreen_topics", maxTokens: 500, input: topicPrompt({ pillarName: slot.pillar.name, language, avoidTitles: existing }) });
    if (!ideas.ok) {
      stopped = ideas.detail; // usually: no AI available right now
      break;
    }
    const topic = pickTopic(parseTopics(ideas.text), existing);
    if (!topic) continue;
    existing.push(topic);

    const result = await produceContent(
      evergreenBrief({ title: topic, pillarName: slot.pillar.name, format: slot.format, language, styleExamples: examples.length > 0 ? examples : undefined, playbook, brandVoice: voiceBrief(identity) || undefined, avoidWords: [...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)], narrator: narratorGender(identity, language) }),
      run,
      { deadline: opts.hardStop },
    );
    if (!result.ok) {
      if (isRetryable(result.detail)) {
        stopped = result.detail;
        break;
      }
      continue;
    }
    // Only posts that pass the full review are banked.
    if (result.outcome !== "eligible") continue;

    const { error } = await admin.from("evergreen_posts").insert({
      brand_id: brandId,
      pillar_id: slot.pillar.id,
      format: slot.format,
      language,
      title: topic,
      hook: result.draft.hook,
      script: result.draft.script,
      caption: result.draft.caption,
      hashtags: result.draft.hashtags,
      source: "ai",
      quality_score: result.score,
    });
    if (!error) written.push(topic);
  }

  if (written.length > 0) {
    await admin.from("notifications").insert({
      brand_id: brandId,
      type: "generation",
      title: `${written.length} evergreen post${written.length === 1 ? "" : "s"} added to your bank`,
      body: `Saved for days when no AI is available: ${written.join("; ")}`.slice(0, 500),
      link: "/brain/evergreen",
    });
  }
  return { written, stopped };
}
