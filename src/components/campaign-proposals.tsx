import { acceptProposal, rejectProposal, requestProposalsAction } from "@/app/campaign-proposal-actions";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import type { Proposal } from "@/lib/campaigns/strategy";
import { readAiTask } from "@/lib/ai-task";
import { isRunning } from "@/lib/ai-task-core";
import { AiTaskStatus } from "./ai-task-status";
import { ChatSuggestions } from "./chat-suggestions";

// AI campaign suggestions waiting for the owner. Nothing is created until accepted.
export async function CampaignProposals() {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data } = await supabase
    .from("campaign_proposals")
    .select("id, payload, created_at")
    .eq("brand_id", brand.id)
    .eq("status", "proposed")
    .order("created_at", { ascending: false })
    .limit(10);
  const proposals = (data ?? []) as { id: string; payload: Proposal; created_at: string }[];
  const isOwner = brand.role === "owner";
  const task = await readAiTask(supabase, brand.id, "campaign_suggestions");
  const working = isRunning(task, new Date());

  return (
    <section className="mb-6 space-y-3">
      <h2 className="text-lg font-semibold">Suggestions ({proposals.length})</h2>
      {isOwner && (
        <form action={requestProposalsAction} className="card space-y-2">
          <label className="label" htmlFor="direction">What should the campaigns be about? (optional)</label>
          <textarea
            className="input"
            id="direction"
            name="direction"
            rows={2}
            maxLength={1500}
            placeholder="e.g. A 2-week series on how RAG works, for beginners, with short videos. Or: first-year money tips for Indians moving to Singapore."
          />
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-secondary" disabled={working}>{working ? "The AI is working…" : "Ask AI for new suggestions"}</button>
            <span className="hint">Leave it empty to let the AI choose from your Brand Brain, the news and what you have posted. Each suggestion comes with its own ideas; accepting one plans its posts.</span>
          </div>
        </form>
      )}
      {isOwner && <ChatSuggestions />}
      <AiTaskStatus task={task} />
      {proposals.length === 0 ? (
        <p className="hint card">
          No suggestions waiting{working ? " yet" : ""}. On the 1st of each month the AI reviews trends, what you have already posted, your Brand Brain and
          your media, and suggests campaigns here. Press “Ask AI for new suggestions” to get some now; accepting one plans its posts
          and starts writing them.
        </p>
      ) : (
        proposals.map((s) => (
          <article key={s.id} className="card space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold">
                  {s.payload.name}
                  {s.payload.writing === "chat" && <span className="badge ml-2" title="Suggested in ChatGPT; accepting it creates a campaign written with ChatGPT">ChatGPT</span>}
                </h3>
                {s.payload.objective && <p className="text-sm">{s.payload.objective}</p>}
              </div>
              <span className="badge">
                {s.payload.startDate} to {s.payload.endDate}
              </span>
            </div>
            {s.payload.rationale && <p className="hint">Why now: {s.payload.rationale}</p>}
            <p className="text-sm">
              {s.payload.targetCount} posts · {s.payload.ideaTitles.length} starting ideas · {s.payload.mediaIds.length} of your media
              {s.payload.researchTopics.length > 0 ? ` · following: ${s.payload.researchTopics.join(", ")}` : ""}
            </p>
            {isOwner && (
              <div className="flex flex-wrap gap-2">
                <form action={acceptProposal}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="btn">Accept and create campaign</button>
                </form>
                <form action={rejectProposal}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="btn-secondary text-danger">Dismiss</button>
                </form>
              </div>
            )}
          </article>
        ))
      )}
    </section>
  );
}
