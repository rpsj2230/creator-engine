import { campaignColor } from "@/lib/campaigns/types";
import type { Campaign } from "@/lib/campaigns/types";
import type { Pillar } from "@/lib/types";
import { pillarOptions } from "@/lib/pillar-options";

// Shared fields for creating and editing a campaign.
export function CampaignFields({ campaign, pillars, writing = "app" }: { campaign?: Campaign; pillars: Pillar[]; writing?: "app" | "chat" }) {
  return (
    <>
      <fieldset className="rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-semibold">Who writes this campaign</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="writing" value="app" defaultChecked={writing !== "chat"} className="mt-1" />
          <span>
            <span className="font-medium">The app&apos;s AI (automatic)</span>: topics and scripts are written for you by the providers in AI Gateway.
          </span>
        </label>
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="radio" name="writing" value="chat" defaultChecked={writing === "chat"} className="mt-1" />
          <span>
            <span className="font-medium">You, with ChatGPT (copy and paste, free)</span>: the campaign&apos;s page gives you a prompt to copy into ChatGPT
            (or Gemini, Claude, Copilot) for the topics, then prompts for the scripts. No AI cost in the app.
          </span>
        </label>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="name">Campaign name</label>
          <input className="input" id="name" name="name" required minLength={2} maxLength={120} defaultValue={campaign?.name ?? ""} placeholder="Singapore cost-of-living series" />
        </div>
        {campaign && (
          <div>
            <label className="label" htmlFor="color">Colour</label>
            <input className="h-10 w-16 cursor-pointer rounded-lg border border-border bg-surface p-1" id="color" name="color" type="color" defaultValue={campaignColor(campaign)} title="Marks this campaign's posts on the Posts calendar" />
          </div>
        )}
      </div>
      <div>
        <label className="label" htmlFor="objective">Objective (optional)</label>
        <input className="input" id="objective" name="objective" maxLength={2000} defaultValue={campaign?.objective ?? ""} placeholder="Grow NRI audience with honest cost breakdowns" />
      </div>
      <div>
        <label className="label" htmlFor="brief">Brief (optional)</label>
        <textarea className="input" id="brief" name="brief" rows={4} maxLength={5000} defaultValue={campaign?.brief ?? ""} placeholder="What this campaign is about, the angle, key points to cover…" />
        <p className="hint mt-1">This is given to the agents alongside the Brand Brain when they write posts for this campaign.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="status">Status</label>
          <select className="input" id="status" name="status" defaultValue={campaign?.status ?? "planning"}>
            <option value="planning">Planning</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="done">Done</option>
            <option value="archived">Archived</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pillar_id">Main pillar (optional)</label>
          <select className="input" id="pillar_id" name="pillar_id" defaultValue={campaign?.pillar_id ?? ""}>
            <option value="">No pillar</option>
            {pillarOptions(pillars).map(({ pillar: p, sub }) => (
              <option key={p.id} value={p.id}>{sub ? `— ${p.name}` : p.name}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-4 rounded-xl border border-border p-4">
        <div>
          <h3 className="font-semibold">Brief for the writer</h3>
          <p className="hint mt-1">The more detail here, the better every post. The AI uses all of it, and it is what lets smaller models write well.</p>
        </div>
        <div>
          <label className="label" htmlFor="audience">Who it is for</label>
          <textarea className="input" id="audience" name="audience" rows={2} maxLength={500} defaultValue={campaign?.audience ?? ""} placeholder="e.g. Indian IT professionals in their late twenties, first six months in Singapore, budgeting for the first time" />
        </div>
        <div>
          <label className="label" htmlFor="key_points">Must cover</label>
          <textarea className="input" id="key_points" name="key_points" rows={3} maxLength={3000} defaultValue={campaign?.key_points ?? ""} placeholder="The points every post should make, one per line" />
        </div>
        <div>
          <label className="label" htmlFor="examples">Examples and local details</label>
          <textarea className="input" id="examples" name="examples" rows={3} maxLength={3000} defaultValue={campaign?.examples ?? ""} placeholder="Real places, prices with their units and dates, everyday situations, mistakes people make. Only what you know is true." />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="avoid_notes">Avoid</label>
            <textarea className="input" id="avoid_notes" name="avoid_notes" rows={2} maxLength={1500} defaultValue={campaign?.avoid_notes ?? ""} placeholder="Topics, phrases or claims to leave out" />
          </div>
          <div>
            <label className="label" htmlFor="call_to_action">Call to action</label>
            <input className="input" id="call_to_action" name="call_to_action" maxLength={500} defaultValue={campaign?.call_to_action ?? ""} placeholder="e.g. Save this for your first week in Singapore" />
          </div>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="starts_on">Starts (optional)</label>
          <input className="input" id="starts_on" name="starts_on" type="date" defaultValue={campaign?.starts_on ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="ends_on">Ends (optional)</label>
          <input className="input" id="ends_on" name="ends_on" type="date" defaultValue={campaign?.ends_on ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="target_count">Target posts (optional)</label>
          <input className="input" id="target_count" name="target_count" type="number" min={1} max={500} defaultValue={campaign?.target_count ?? ""} />
          <p className="hint mt-1">A goal, not a limit: the campaign page offers to make the posts still missing to reach it.</p>
        </div>
      </div>
      {campaign && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="respread" defaultChecked className="mt-1" />
          <span>When the dates change, move this campaign&apos;s posts that are not approved yet onto the new dates (at most three a day).</span>
        </label>
      )}
    </>
  );
}
