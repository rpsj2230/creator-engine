import type { ReactNode } from "react";
import { pillarOptions } from "@/lib/pillar-options";
import { addIdea, addSource, collectNow, deleteSource, dismissItem, saveItemAsIdea, setIdeaStatus, toggleSource } from "@/app/research-actions";
import { createFromIdea } from "@/app/content-actions";

export type PanelSource = {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  pillar_id: string | null;
  campaign_id: string | null;
  last_status: string | null;
  last_error: string | null;
  last_fetched_at: string | null;
};
export type PanelItem = { id: string; title: string; url: string; summary: string | null; published_at: string | null; source_id: string };
export type PanelIdea = {
  id: string;
  title: string;
  angle: string | null;
  origin: string;
  status: string;
  source_url: string | null;
  pillar_id: string | null;
  campaign_id: string | null;
};
export type PanelPillar = { id: string; name: string; parent_id: string | null };

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-SG", { dateStyle: "medium" }) : "not read yet");

type Common = { pillars: PanelPillar[]; back: string; campaignId: string | null; editable: boolean };

function PillarSelect({ pillars, id }: { pillars: PanelPillar[]; id?: string }) {
  return (
    <select className="input" id={id} name="pillar_id" defaultValue="">
      <option value="">No pillar</option>
      {pillarOptions(pillars).map(({ pillar: p, sub }) => (
<option key={p.id} value={p.id}>{sub ? `— ${p.name}` : p.name}</option>
      ))}
    </select>
  );
}

const pillarNameIn = (pillars: PanelPillar[]) => (id: string | null) => pillars.find((p) => p.id === id)?.name ?? "No pillar";

// Ideas: one-line topics, each waiting to become one post.
export function IdeasList({ ideas, pillars, back, campaignId, editable, empty }: Common & { ideas: PanelIdea[]; empty?: ReactNode }) {
  const pillarName = pillarNameIn(pillars);
  return (
    <div>
      {ideas.length === 0 ? (
        <p className="hint card">{empty ?? "No ideas yet. Save items from the news radar, or add your own."}</p>
      ) : (
        <ul className="space-y-2">
          {ideas.map((idea) => (
            <li key={idea.id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold">{idea.title}</h3>
                  {idea.angle && <p className="text-sm">{idea.angle}</p>}
                  <p className="hint mt-1 flex flex-wrap items-center gap-1">
                    <span className="badge">{pillarName(idea.pillar_id)}</span>
                    <span className="badge">{idea.origin === "owner" ? "Your idea" : idea.origin === "research" ? "From the news" : "From the AI"}</span>
                    {idea.status === "shortlisted" && <span className="badge border-accent text-accent">Shortlisted: used first</span>}
                    {idea.status === "used" && <span className="badge">Already a post</span>}
                    {idea.source_url && <a className="font-semibold text-accent" href={idea.source_url} target="_blank" rel="noreferrer">Source</a>}
                  </p>
                </div>
                {editable && idea.status !== "used" && (
                  <div className="flex flex-wrap gap-2">
                    <form action={createFromIdea}>
                      <input type="hidden" name="idea_id" value={idea.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs" title="Makes this one idea into a post now and starts writing it">Make a post now</button>
                    </form>
                    <form action={setIdeaStatus}>
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="id" value={idea.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs" name="status" value={idea.status === "shortlisted" ? "new" : "shortlisted"}>
                        {idea.status === "shortlisted" ? "Unshortlist" : "Shortlist"}
                      </button>
                    </form>
                    <form action={setIdeaStatus}>
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="id" value={idea.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs text-danger" name="status" value="rejected">Reject</button>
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
          <summary className="cursor-pointer text-sm font-semibold">Add your own idea{campaignId ? " to this campaign" : ""}</summary>
          <form action={addIdea} className="mt-3 space-y-3">
            <input type="hidden" name="back" value={back} />
            {campaignId && <input type="hidden" name="campaign_id" value={campaignId} />}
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
              <PillarSelect pillars={pillars} id="idea_pillar" />
            </div>
            <button className="btn-secondary">Add idea</button>
          </form>
        </details>
      )}
    </div>
  );
}

// The news radar: new articles from the sources, waiting for you to save
// one as an idea or dismiss it. "Check sources now" reads the sources at once
// (they are also read every day by themselves).
export function RadarList({ items, sources, back, editable }: { items: PanelItem[]; sources: PanelSource[]; back: string; editable: boolean }) {
  const sourceName = (id: string) => sources.find((s) => s.id === id)?.name ?? "Source";
  return (
    <div>
      {editable && sources.length > 0 && (
        <form action={collectNow} className="mb-2">
          <input type="hidden" name="back" value={back} />
          <button className="btn-secondary min-h-9 px-3">Check sources now</button>
          <span className="hint ml-2">Sources are also read every day by themselves.</span>
        </form>
      )}
      {items.length === 0 ? (
        <p className="hint card">{sources.length === 0 ? "No sources yet. Follow a news topic below and new articles appear here." : "Nothing new. Press Check sources now, or wait for tomorrow's read."}</p>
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
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="id" value={item.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs">Save as idea</button>
                    </form>
                    <form action={dismissItem}>
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="id" value={item.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs">Dismiss</button>
                    </form>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The sources the radar reads: news topics and feeds.
export function SourcesList({ sources, pillars, back, campaignId, editable }: Common & { sources: PanelSource[] }) {
  const pillarName = pillarNameIn(pillars);
  return (
    <div>
      {sources.length > 0 && (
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
                  {pillarName(source.pillar_id)} · read {day(source.last_fetched_at)}
                  {source.last_error ? ` · ${source.last_error}` : ""}
                </p>
              </div>
              {editable && (
                <div className="flex gap-2">
                  <form action={toggleSource}>
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="id" value={source.id} />
                    <button className="btn-secondary min-h-8 px-3 text-xs" name="enabled" value={source.enabled ? "false" : "true"}>
                      {source.enabled ? "Pause" : "Resume"}
                    </button>
                  </form>
                  <form action={deleteSource}>
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="id" value={source.id} />
                    <button className="btn-secondary min-h-8 px-3 text-xs text-danger">Remove</button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="grid gap-3 sm:grid-cols-2">
          <form action={addSource} className="card space-y-3">
            <input type="hidden" name="kind" value="news" />
            <input type="hidden" name="back" value={back} />
            {campaignId && <input type="hidden" name="campaign_id" value={campaignId} />}
            <h3 className="font-semibold">Follow a news topic</h3>
            <div>
              <label className="label" htmlFor={`query_${campaignId ?? "brand"}`}>Topic</label>
              <input className="input" id={`query_${campaignId ?? "brand"}`} name="query" required minLength={2} placeholder="AI agents" />
            </div>
            <div>
              <label className="label" htmlFor={`country_${campaignId ?? "brand"}`}>News edition</label>
              <select className="input" id={`country_${campaignId ?? "brand"}`} name="country">
                <option value="IN">India</option>
                <option value="SG">Singapore</option>
              </select>
            </div>
            <div>
              <label className="label">Pillar</label>
              <PillarSelect pillars={pillars} />
            </div>
            <button className="btn-secondary">Follow topic</button>
          </form>
          <form action={addSource} className="card space-y-3">
            <input type="hidden" name="kind" value="feed" />
            <input type="hidden" name="back" value={back} />
            {campaignId && <input type="hidden" name="campaign_id" value={campaignId} />}
            <h3 className="font-semibold">Add an RSS or Atom feed</h3>
            <div>
              <label className="label" htmlFor={`name_${campaignId ?? "brand"}`}>Name</label>
              <input className="input" id={`name_${campaignId ?? "brand"}`} name="name" required maxLength={120} />
            </div>
            <div>
              <label className="label" htmlFor={`url_${campaignId ?? "brand"}`}>Feed address</label>
              <input className="input" id={`url_${campaignId ?? "brand"}`} name="url" type="url" required placeholder="https://example.com/feed.xml" />
            </div>
            <div>
              <label className="label">Pillar</label>
              <PillarSelect pillars={pillars} />
            </div>
            <button className="btn-secondary">Add feed</button>
          </form>
        </div>
      )}
    </div>
  );
}

// The research tools for the brand as a whole (Brand Brain → Research):
// ideas, the news radar and its sources, in that order.
// `ideasPager` and `radarPager` go under their lists when the page shows the
// lists a page at a time; the counts in the headings are then the totals.
export function ResearchPanel({
  sources,
  items,
  ideas,
  pillars,
  back,
  campaignId,
  editable,
  ideasTotal,
  itemsTotal,
  ideasPager,
  radarPager,
}: Common & { sources: PanelSource[]; items: PanelItem[]; ideas: PanelIdea[]; ideasTotal?: number; itemsTotal?: number; ideasPager?: ReactNode; radarPager?: ReactNode }) {
  return (
    <div className="space-y-8">
      <section id="ideas" className="scroll-mt-4">
        <h2 className="mb-2 text-lg font-semibold">Ideas ({ideasTotal ?? ideas.length})</h2>
        <IdeasList ideas={ideas} pillars={pillars} back={back} campaignId={campaignId} editable={editable} />
        {ideasPager}
      </section>
      <section id="radar" className="scroll-mt-4">
        <h2 className="mb-2 text-lg font-semibold">News radar ({itemsTotal ?? items.length} new)</h2>
        <RadarList items={items} sources={sources} back={back} editable={editable} />
        {radarPager}
      </section>
      <section>
        <h2 className="mb-2 text-lg font-semibold">Sources ({sources.length})</h2>
        <SourcesList sources={sources} pillars={pillars} back={back} campaignId={campaignId} editable={editable} />
      </section>
    </div>
  );
}
