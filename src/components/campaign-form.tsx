import type { Campaign } from "@/lib/campaigns/types";
import type { Pillar } from "@/lib/types";

// Shared fields for creating and editing a campaign.
export function CampaignFields({ campaign, pillars }: { campaign?: Campaign; pillars: Pillar[] }) {
  return (
    <>
      <div>
        <label className="label" htmlFor="name">Campaign name</label>
        <input className="input" id="name" name="name" required minLength={2} maxLength={120} defaultValue={campaign?.name ?? ""} placeholder="Singapore cost-of-living series" />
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
            {pillars.map((p) => (
              <option key={p.id} value={p.id}>{p.parent_id ? `— ${p.name}` : p.name}</option>
            ))}
          </select>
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
        </div>
      </div>
    </>
  );
}
