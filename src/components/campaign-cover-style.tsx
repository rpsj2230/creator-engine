import Link from "@/components/app-link";
import { setCampaignCoverStyle } from "@/app/presenter-actions";
import { coverStyle, styleSummary } from "@/lib/media/cover-style-core";
import type { PresenterSettings } from "@/lib/media/presenter-core";
import { AUTO_STYLE, campaignStyleChoice, everyStyleOff } from "@/lib/media/presenter-settings-core";
import { CoverStylePreview, type CoverColors } from "./cover-style-preview";

// A campaign's cover style (owner only, once the presenter is on): every
// cover of the campaign that shows the owner is drawn in it, or the
// campaign takes the next style in turn and keeps it (Automatic).
export function CampaignCoverStyle({ campaignId, presenter, colors }: { campaignId: string; presenter: PresenterSettings; colors: CoverColors }) {
  const { current, options } = campaignStyleChoice(presenter, campaignId);
  const chosen = current === AUTO_STYLE ? null : coverStyle(presenter, current);
  const chosenOff = chosen ? presenter.coverStylesOff.includes(chosen.key) : false;
  const now = chosen
    ? `“${chosen.name}”${chosenOff ? ", switched off in Settings, so its covers take turns for now" : ""}`
    : "Automatic: the campaign keeps the style its first cover got";
  return (
    <div id="cover-style" className="card mt-3 scroll-mt-4">
      <div className="flex flex-wrap items-start gap-4">
        <form action={setCampaignCoverStyle} className="min-w-56 flex-1 space-y-2">
          <input type="hidden" name="campaign_id" value={campaignId} />
          <label className="label" htmlFor="cover_style">Cover style</label>
          <div className="flex flex-wrap gap-2">
            <select id="cover_style" name="style" className="input w-auto min-w-0 flex-1" defaultValue={current}>
              {options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <button className="btn-secondary">Save</button>
          </div>
          <p className="hint">
            Every cover in this campaign uses this style. Now: {now}. It applies to covers that show you; covers already made keep
            theirs. The styles are in{" "}
            <Link href="/settings#cover-styles" className="text-accent hover:underline">Settings → Presenter</Link>.
          </p>
          {everyStyleOff(presenter) && <p className="text-sm font-medium text-warn">Every style is off, so covers do not show you.</p>}
        </form>
        {chosen && <CoverStylePreview spec={chosen.spec} colors={colors} label={`Sketch of “${chosen.name}”: ${styleSummary(chosen.spec)}`} dim={chosenOff} />}
      </div>
    </div>
  );
}
