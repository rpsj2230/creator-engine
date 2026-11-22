import type { Metadata } from "next";
import { createFromIdea } from "@/app/content-actions";
import { addIdea, addSource, collectNow, deleteSource, dismissItem, saveItemAsIdea, setIdeaStatus, toggleSource } from "@/app/research-actions";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Research" };

type Source = { id: string; name: string; url: string; enabled: boolean; pillar_id: string | null; last_status: string | null; last_error: string | null; last_fetched_at: string | null };
type Item = { id: string; title: string; url: string; summary: string | null; published_at: string | null; source_id: string };
type Idea = { id: string; title: string; angle: string | null; origin: string; status: string; source_url: string | null; pillar_id: string | null };

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-SG", { dateStyle: "medium" }) : "undated");

export default async function ResearchPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const [sourcesR, itemsR, ideasR, pillarsR] = await Promise.all([
    supabase.from("research_sources").select("*").eq("brand_id", brand.id).order("created_at"),
    supabase
      .from("research_items")
      .select("id, title, url, summary, published_at, source_id")
      .eq("brand_id", brand.id)
      .eq("dismissed", false)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(40),
    supabase.from("ideas").select("id, title, angle, origin, status, source_url, pillar_id").eq("brand_id", brand.id).neq("status", "rejected").order("created_at", { ascending: false }).limit(100),
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
  ]);
  const failed = sourcesR.error ?? itemsR.error ?? ideasR.error ?? pillarsR.error;
  if (failed) throw new Error(failed.message);
  const sources = (sourcesR.data ?? []) as Source[];
  const items = (itemsR.data ?? []) as Item[];
  const ideas = (ideasR.data ?? []) as Idea[];
  const pillars = (pillarsR.data ?? []) as Pillar[];
  const pillarName = (id: string | null) => pillars.find((p) => p.id === id)?.name ?? "No pillar";
  const sourceName = (id: string) => sources.find((s) => s.id === id)?.name ?? "Source";
  const editable = canEdit(brand.role);

  const pillarSelect = (id: string) => (
    <select className="input" id={id} name="pillar_id" defaultValue="">
      <option value="">No pillar</option>
      {pillars.map((p) => (
        <option key={p.id} value={p.id}>{p.parent_id ? `— ${p.name}` : p.name}</option>
      ))}
    </select>
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Research: {brand.name}</h1>
        {editable && sources.length > 0 && (
          <form action={collectNow}>
            <button className="btn">Collect now</button>
          </form>
        )}
      </div>
      <Flash {...flash} />
      <p className="hint mb-6">
        Sources are read automatically once a day after deployment, and whenever you press Collect now. Every item keeps
        its link and date so later content can cite it.
      </p>

      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">Idea library ({ideas.length})</h2>
        {ideas.length === 0 ? (
          <p className="hint card">No ideas yet. Save items from the radar below or add your own.</p>
        ) : (
          <ul className="space-y-2">
            {ideas.map((idea) => (
              <li key={idea.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold">{idea.title}</h3>
                    {idea.angle && <p className="text-sm">{idea.angle}</p>}
                    <p className="hint mt-1">
                      <span className="badge mr-1">{pillarName(idea.pillar_id)}</span>
                      <span className="badge mr-1">{idea.origin === "owner" ? "Your idea" : idea.origin === "research" ? "From research" : "From agent"}</span>
                      {idea.status === "shortlisted" && <span className="badge mr-1 border-accent text-accent">Shortlisted</span>}
                      {idea.status === "used" && <span className="badge mr-1">Used</span>}
                      {idea.source_url && (
                        <a className="font-semibold text-accent" href={idea.source_url} target="_blank" rel="noreferrer">Source</a>
                      )}
                    </p>
                  </div>
                  {editable && idea.status !== "used" && (
                    <div className="flex flex-wrap gap-2">
                    <form action={createFromIdea}>
                      <input type="hidden" name="idea_id" value={idea.id} />
                      <button className="btn-secondary">Create content</button>
                    </form>
                    <form action={setIdeaStatus} className="flex gap-2">
                      <input type="hidden" name="id" value={idea.id} />
                      <button className="btn-secondary" name="status" value={idea.status === "shortlisted" ? "new" : "shortlisted"}>
                        {idea.status === "shortlisted" ? "Remove from shortlist" : "Shortlist"}
                      </button>
                      <button className="btn-secondary" name="status" value="rejected">Reject</button>
                    </form>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <details className="card mt-3">
            <summary className="cursor-pointer text-sm font-semibold">Add your own idea</summary>
            <form action={addIdea} className="mt-3 space-y-3">
              <div>
                <label className="label" htmlFor="idea_title">Idea</label>
                <input className="input" id="idea_title" name="title" required minLength={5} maxLength={200} />
              </div>
              <div>
                <label className="label" htmlFor="idea_angle">Angle or notes (optional)</label>
                <textarea className="input" id="idea_angle" name="angle" rows={2} maxLength={1000} />
              </div>
              <div className="max-w-xs">
                <label className="label" htmlFor="idea_pillar">Pillar</label>
                {pillarSelect("idea_pillar")}
              </div>
              <button className="btn-secondary">Add idea</button>
            </form>
          </details>
        )}
      </section>

      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">Trend radar ({items.length} unreviewed)</h2>
        {items.length === 0 ? (
          <p className="hint card">{sources.length === 0 ? "Add a source below to start collecting." : "Nothing new. Press Collect now to check the sources."}</p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="card">
                <a className="font-semibold hover:underline" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                {item.summary && <p className="mt-1 line-clamp-2 text-sm">{item.summary}</p>}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="hint">{sourceName(item.source_id)} · {day(item.published_at)}</p>
                  {editable && (
                    <div className="flex gap-2">
                      <form action={saveItemAsIdea}>
                        <input type="hidden" name="id" value={item.id} />
                        <button className="btn-secondary">Save as idea</button>
                      </form>
                      <form action={dismissItem}>
                        <input type="hidden" name="id" value={item.id} />
                        <button className="btn-secondary">Dismiss</button>
                      </form>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Sources ({sources.length})</h2>
        <ul className="mb-3 space-y-2">
          {sources.map((source) => (
            <li key={source.id} className="card flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold">
                  {source.name}
                  {!source.enabled && <span className="badge ml-2">Paused</span>}
                  {source.last_status === "error" && <span className="badge ml-2 border-danger text-danger">Failed</span>}
                </h3>
                <p className="hint">
                  {pillarName(source.pillar_id)} · {source.last_fetched_at ? `last read ${day(source.last_fetched_at)}` : "not read yet"}
                  {source.last_error ? ` · ${source.last_error}` : ""}
                </p>
              </div>
              {editable && (
                <div className="flex gap-2">
                  <form action={toggleSource}>
                    <input type="hidden" name="id" value={source.id} />
                    <button className="btn-secondary" name="enabled" value={source.enabled ? "false" : "true"}>{source.enabled ? "Pause" : "Resume"}</button>
                  </form>
                  <form action={deleteSource}>
                    <input type="hidden" name="id" value={source.id} />
                    <button className="btn-secondary text-danger">Remove</button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
        {editable && (
          <div className="grid gap-3 sm:grid-cols-2">
            <form action={addSource} className="card space-y-3">
              <input type="hidden" name="kind" value="news" />
              <h3 className="font-semibold">Follow a news topic</h3>
              <div>
                <label className="label" htmlFor="query">Topic</label>
                <input className="input" id="query" name="query" required minLength={2} placeholder="AI agents" />
              </div>
              <div>
                <label className="label" htmlFor="country">News edition</label>
                <select className="input" id="country" name="country">
                  <option value="IN">India</option>
                  <option value="SG">Singapore</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="news_pillar">Pillar</label>
                {pillarSelect("news_pillar")}
              </div>
              <button className="btn-secondary">Follow topic</button>
            </form>
            <form action={addSource} className="card space-y-3">
              <input type="hidden" name="kind" value="feed" />
              <h3 className="font-semibold">Add an RSS or Atom feed</h3>
              <div>
                <label className="label" htmlFor="name">Name</label>
                <input className="input" id="name" name="name" required maxLength={120} />
              </div>
              <div>
                <label className="label" htmlFor="url">Feed address</label>
                <input className="input" id="url" name="url" type="url" required placeholder="https://example.com/feed.xml" />
              </div>
              <div>
                <label className="label" htmlFor="feed_pillar">Pillar</label>
                {pillarSelect("feed_pillar")}
              </div>
              <button className="btn-secondary">Add feed</button>
              <p className="hint">Blogs, official sites and YouTube channels all publish feeds.</p>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
