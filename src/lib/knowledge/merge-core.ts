// Merging Personal knowledge facts that say the same thing (the same question
// answered on several posts, in other words). Pure: the prompt and the
// reading of the reply, tested directly.

export type MergeFact = { id: string; title: string; body: string; tags: string[] | null; created_at: string };
export type MergeGroup = { keep: string; remove: string[]; title: string; body: string };

export function mergePrompt(facts: MergeFact[]): string {
  return [
    "Below are personal facts the creator confirmed, oldest first. Some state the same thing more than once (the same question answered on different posts, perhaps in other words).",
    "Group the facts that are about the same single thing. Do not group facts that are only related (renting and buying are different; the city they came from and the year they moved are different facts). For each group write one merged fact: a short title, and a body that keeps every distinct detail from the group in the creator's own first-person words. Where the facts disagree, keep the newer one (higher number).",
    `Facts:\n${facts.map((f, i) => `${i + 1}. ${f.title}: ${f.body.slice(0, 500)}`).join("\n")}`,
    'Reply with only a JSON object: {"groups": [{"items": [number], "title": string, "body": string}]}. Leave out facts that have no duplicate.',
  ].join("\n\n");
}

export function parseMergeReply(text: string, facts: MergeFact[]): MergeGroup[] {
  const start = text.indexOf("{");
  if (start === -1) return [];
  let data: unknown = null;
  for (let end = text.lastIndexOf("}"); end > start && data === null; end = text.lastIndexOf("}", end - 1)) {
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      data = null;
    }
  }
  const groups = (data as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  const used = new Set<number>();
  const out: MergeGroup[] = [];
  for (const g of groups as { items?: unknown; title?: unknown; body?: unknown }[]) {
    if (!Array.isArray(g?.items) || typeof g.title !== "string" || typeof g.body !== "string") continue;
    const idx = [...new Set(g.items.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= facts.length && !used.has(n - 1)).map((n) => n - 1))].sort((a, b) => a - b);
    const title = g.title.replace(/\s+/g, " ").trim().slice(0, 120);
    const body = g.body.replace(/\s+/g, " ").trim().slice(0, 5000);
    if (idx.length < 2 || title.length < 3 || body.length < 3) continue;
    idx.forEach((i) => used.add(i));
    // The newest fact is kept (it carries the latest wording and date).
    const keep = facts[idx[idx.length - 1]].id;
    out.push({ keep, remove: idx.slice(0, -1).map((i) => facts[i].id), title, body });
  }
  return out;
}

// The tags of a merged fact: every tag of the group, re-tagged afterwards.
export function mergedTags(groupTags: (string[] | null)[], taggedMark: string): string[] {
  return [...new Set(groupTags.flatMap((t) => t ?? []))].filter((t) => t !== taggedMark);
}
