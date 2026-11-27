import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WRITER_NOTE } from "./batch";
import { NEW_CHATGPT_RULES_SINCE } from "./chatgpt-written-core";

// Posts whose current words were pasted back from ChatGPT ("no AI"). Each
// import marks the post's summary and keeps a version with the same note,
// whose time says when it was written. Listed under Posts → Written with
// ChatGPT, to rewrite those written before the newer hook, cover and script
// rules.

export type ChatGptPost = {
  id: string;
  title: string;
  hook: string;
  status: string;
  format: string;
  date: string | null;
  writtenAt: string;
  newRules: boolean;
  scheduled: boolean;
  published: boolean;
};

export async function recentChatGptPosts(db: SupabaseClient, brandId: string, days: number): Promise<ChatGptPost[]> {
  const since = Date.now() - Math.max(1, days) * 86_400_000;
  const rulesSince = Date.parse(NEW_CHATGPT_RULES_SINCE);
  const { data: rows } = await db
    .from("content_items")
    .select("id, title, hook, status, format, proposed_date, updated_at")
    .eq("brand_id", brandId)
    .ilike("quality_summary", `${WRITER_NOTE.chat}%`)
    .limit(3000);
  type Row = { id: string; title: string; hook: string | null; status: string; format: string; proposed_date: string | null; updated_at: string };
  const posts = (rows ?? []) as Row[];
  const out: ChatGptPost[] = [];
  for (let i = 0; i < posts.length; i += 150) {
    const part = posts.slice(i, i + 150);
    const ids = part.map((p) => p.id);
    const [{ data: versions }, { data: jobs }] = await Promise.all([
      db.from("content_versions").select("content_id, created_at").in("content_id", ids).eq("note", WRITER_NOTE.chat).order("created_at", { ascending: false }).limit(2000),
      db.from("publish_jobs").select("content_id, status").in("content_id", ids).in("status", ["queued", "publishing", "published"]),
    ]);
    const writtenAt = new Map<string, string>();
    for (const v of (versions ?? []) as { content_id: string; created_at: string }[]) if (!writtenAt.has(v.content_id)) writtenAt.set(v.content_id, v.created_at);
    const jobsOf = new Map<string, string[]>();
    for (const j of (jobs ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j.status]);
    for (const p of part) {
      const at = writtenAt.get(p.id) ?? p.updated_at;
      // Times are compared as times (the database writes "+00:00", not "Z").
      const t = Date.parse(at);
      if (!(t >= since)) continue;
      const js = jobsOf.get(p.id) ?? [];
      out.push({
        id: p.id,
        title: p.title,
        hook: p.hook ?? "",
        status: p.status,
        format: p.format,
        date: p.proposed_date,
        writtenAt: at,
        newRules: t >= rulesSince,
        scheduled: js.some((s) => s === "queued" || s === "publishing"),
        published: p.status === "published" || js.includes("published"),
      });
    }
  }
  return out;
}
