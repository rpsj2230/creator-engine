import type { Metadata } from "next";
import Link from "@/components/app-link";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { addKnowledge, confirmAllKnowledge, confirmKnowledge, deleteKnowledge, dismissKnowledgeGroup, findDuplicatesAction, mergeKnowledgeGroup, toggleCoreKnowledge } from "@/app/actions";
import { readSuggestions } from "@/lib/knowledge/merge";
import { CORE_TAG, RETRIEVAL_THRESHOLD, topicsInTags } from "@/lib/knowledge/topics";
import { KNOWLEDGE_PROMPTS } from "@/lib/knowledge/seed";
import { BrainNav } from "@/components/brain-nav";
import { Flash } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Personal knowledge" };

const KINDS = [
  ["experience", "Experience"],
  ["opinion", "Opinion"],
  ["story", "Story"],
  ["fact", "Fact about me"],
  ["preference", "Preference"],
  ["boundary", "Boundary"],
] as const;

type Item = { id: string; kind: string; title: string; body: string; verified: boolean; created_at: string; tags: string[] | null };

// Looking for duplicates runs after the page has answered.
export const maxDuration = 300;

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : undefined);
  const flash = { error: one("error"), notice: one("notice") };
  // A prompt chosen below fills in the form.
  const prompt = KNOWLEDGE_PROMPTS.find((p) => p.title === one("prompt"));
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("personal_knowledge")
    .select("id, kind, title, body, verified, created_at, tags")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const items = (data ?? []) as Item[];
  const editable = canEdit(brand.role);
  const isOwner = brand.role === "owner";
  const waiting = items.filter((item) => !item.verified);
  const duplicates = isOwner ? await readSuggestions(supabase, brand.id) : [];
  const confirmedCount = items.length - waiting.length;
  const coreCount = items.filter((item) => item.verified && (item.tags ?? []).includes(CORE_TAG)).length;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: {brand.name}</h1>
      <BrainNav current="/brain/knowledge" />
      <Flash {...flash} />
      <p className="hint mb-4">
        Real experiences, opinions and boundaries that content may draw on. Content is never allowed to present a
        personal experience that is not recorded and verified here.
      </p>
      <p className="hint mb-4 rounded-lg border border-border px-3 py-2">
        {confirmedCount <= RETRIEVAL_THRESHOLD
          ? `All ${confirmedCount} confirmed facts are given to the writer and reviewers with every post. Past ${RETRIEVAL_THRESHOLD}, each post gets your core profile, your boundaries and the facts whose topics match it, so the cost stays the same however many facts you add.`
          : `${confirmedCount} confirmed facts: each post gets your core profile (${coreCount}), your boundaries and the facts whose topics and words match it.`}{" "}
        Topics are tagged automatically; pin a fact to your core profile when every post should know it.
      </p>
      {isOwner && (
        <section className="card mb-4" id="duplicates">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Possible duplicates{duplicates.length > 0 ? ` (${duplicates.length})` : ""}</h2>
            <form action={findDuplicatesAction}>
              <button className="btn-secondary min-h-9 px-3 text-sm">Find possible duplicates</button>
            </form>
          </div>
          <p className="hint mt-1">
            Facts that seem to say the same thing, with a merged version. Nothing changes until you press Merge; edit the merged words first
            if you like. “Not duplicates” keeps them apart and they are not suggested again. New suggestions are looked for by themselves once 20
            new facts have arrived.
          </p>
          {duplicates.length === 0 && <p className="hint mt-2">No possible duplicates right now.</p>}
          <ul className="mt-3 space-y-4">
            {duplicates.map((g) => (
              <li key={g.keep} className="rounded-xl border border-border p-3">
                <p className="text-sm font-medium">These {g.facts.length} facts:</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {g.facts.map((f) => (
                    <li key={f.id}>
                      <span className="font-medium">{f.title}</span>: <span className="text-muted">{f.body.slice(0, 300)}{f.body.length > 300 ? "…" : ""}</span>
                    </li>
                  ))}
                </ul>
                <form action={mergeKnowledgeGroup} className="mt-3 space-y-2">
                  <input type="hidden" name="keep" value={g.keep} />
                  <input type="hidden" name="remove" value={JSON.stringify(g.remove)} />
                  <label className="label" htmlFor={`mt_${g.keep}`}>Merged into one fact</label>
                  <input className="input" id={`mt_${g.keep}`} name="title" defaultValue={g.title} maxLength={120} required />
                  <textarea className="input" name="body" rows={3} defaultValue={g.body} maxLength={5000} required aria-label="Merged words" />
                  <button className="btn min-h-9 px-3">Merge</button>
                </form>
                <form action={dismissKnowledgeGroup} className="mt-2">
                  <input type="hidden" name="ids" value={JSON.stringify([g.keep, ...g.remove])} />
                  <button className="btn-secondary min-h-9 px-3">Not duplicates</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      {isOwner && waiting.length > 0 && (
        <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 border-warn">
          <p className="text-sm">
            <span className="font-semibold">{waiting.length} item{waiting.length === 1 ? " waits" : "s wait"} for your confirmation.</span> They were
            drafted from what you already told the system, and each says where from. Correct any that are not quite right, then
            confirm; until then the writer does not see them.
          </p>
          <form action={confirmAllKnowledge}>
            <button className="btn-secondary">Confirm all {waiting.length}</button>
          </form>
        </div>
      )}
      {editable && (
        <details className="card mb-4" open={Boolean(prompt)}>
          <summary className="cursor-pointer font-semibold">Ideas for what to record: your real experiences, stories and opinions</summary>
          <p className="hint mt-2">
            Only you know these, so the system never writes them for you. Choose one and the form below is filled in with its questions;
            answer in your own words.
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {KNOWLEDGE_PROMPTS.map((p) => (
              <li key={p.title}>
                <Link href={`/brain/knowledge?prompt=${encodeURIComponent(p.title)}#add`} className={`badge min-h-8 px-3 text-xs ${prompt?.title === p.title ? "border-accent text-accent" : ""}`}>
                  {p.title}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {editable && (
        <form action={addKnowledge} className="card mb-6 scroll-mt-4 space-y-3" id="add" key={prompt?.title ?? "blank"}>
          <h2 className="font-semibold">Add an item</h2>
          {prompt && <p className="hint">{prompt.prompt}</p>}
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div>
              <label className="label" htmlFor="kind">Type</label>
              <select className="input" id="kind" name="kind" defaultValue={prompt?.kind ?? "experience"}>
                {KINDS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="title">Title</label>
              <input className="input" id="title" name="title" required minLength={3} maxLength={120} defaultValue={prompt?.title ?? ""} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="body">Details</label>
            <textarea className="input" id="body" name="body" rows={4} required minLength={10} maxLength={5000} placeholder={prompt?.prompt ?? ""} />
          </div>
          <button className="btn">Add to library</button>
        </form>
      )}
      {items.length === 0 ? (
        <p className="hint">Nothing recorded yet.</p>
      ) : (
        <ul className="space-y-3">
          {slicePage(items, params.page).rows.map((item) => (
            <li key={item.id} className="card">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{item.title}</h3>
                <span className="flex flex-wrap items-center gap-2">
                  {(item.tags ?? []).includes(CORE_TAG) && <span className="badge border-accent text-accent">Core profile</span>}
                  <span className="badge">{KINDS.find(([value]) => value === item.kind)?.[1] ?? item.kind}</span>
                  <span className={`badge ${item.verified ? "" : "border-warn"}`}>{item.verified ? "Confirmed by you" : "Awaiting your confirmation"}</span>
                </span>
              </div>
              <p className="whitespace-pre-wrap text-sm">{item.body}</p>
              {topicsInTags(item.tags).length > 0 && (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {topicsInTags(item.tags).map((topic) => (
                    <span key={topic} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">{topic.replace(/_/g, " ")}</span>
                  ))}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {isOwner && !item.verified && (
                  <form action={confirmKnowledge}>
                    <input type="hidden" name="id" value={item.id} />
                    <button className="btn-secondary min-h-8 px-3 text-sm">Confirm</button>
                  </form>
                )}
                {isOwner && item.verified && (
                  <form action={toggleCoreKnowledge}>
                    <input type="hidden" name="id" value={item.id} />
                    <button className="text-sm font-medium text-accent">{(item.tags ?? []).includes(CORE_TAG) ? "Remove from core profile" : "Pin to core profile"}</button>
                  </form>
                )}
                {editable && (
                  <form action={deleteKnowledge}>
                    <input type="hidden" name="id" value={item.id} />
                    <button className="text-sm font-medium text-danger">Remove</button>
                  </form>
                )}
              </div>
              {isOwner && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-medium text-accent">{item.verified ? "Correct it" : "Correct it, then confirm"}</summary>
                  <form action={confirmKnowledge} className="mt-2 space-y-2">
                    <input type="hidden" name="id" value={item.id} />
                    <input className="input" name="title" defaultValue={item.title} required minLength={3} maxLength={120} aria-label="Title" />
                    <textarea className="input" name="body" rows={5} defaultValue={item.body} required minLength={10} maxLength={5000} aria-label="Details" />
                    <button className="btn-secondary min-h-8 px-3 text-sm">Save and confirm</button>
                  </form>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager page={slicePage(items, params.page).page} path="/brain/knowledge" params={params} label="facts" />
    </div>
  );
}
