import Link from "@/components/app-link";
import { InPlaceForm } from "@/components/in-place-form";
import { campaignDatesChoice } from "@/app/campaign-actions";
import type { CampaignDates } from "@/lib/campaigns/calendar";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const range = (dates: string[]) => {
  const unique = [...new Set(dates)].sort();
  return unique.length <= 3 ? unique.map(day).join(", ") : `${day(unique[0])} to ${day(unique[unique.length - 1])}`;
};

// When a campaign's posts do not fit its dates, the owner chooses what to do.
// Shown on the campaign's page, and (with `link`) in Needs me.
export function CampaignDatesPanel({ fit, link = false, editable = true }: { fit: CampaignDates; link?: boolean; editable?: boolean }) {
  if (fit.outside.length === 0 && fit.extra.length === 0) return null;
  const choice = (value: string, label: string) => (
    <InPlaceForm action={campaignDatesChoice} submitLabel={label} className="inline-block">
      <input type="hidden" name="campaign_id" value={fit.campaign.id} />
      <input type="hidden" name="choice" value={value} />
    </InPlaceForm>
  );
  const dates = `${fit.campaign.starts_on ? day(fit.campaign.starts_on) : "now"} – ${fit.campaign.ends_on ? day(fit.campaign.ends_on) : "no end"}`;
  return (
    <div className="card mb-4 space-y-3 border-warn">
      <p className="font-semibold">
        {link ? (
          <Link href={`/campaigns/${fit.campaign.id}`} className="hover:underline">{fit.campaign.name}</Link>
        ) : (
          "This campaign's dates"
        )}
        <span className="hint font-normal"> · {dates}</span>
      </p>
      {fit.outside.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">
            <span className="font-medium">{fit.outside.length} post{fit.outside.length === 1 ? " is" : "s are"} dated outside the campaign</span> ({range(fit.outside.map((p) => p.date))}),
            because its days were full when {fit.outside.length === 1 ? "it was" : "they were"} planned.
          </p>
          {editable && (
            <div className="flex flex-wrap gap-2">
              {fit.campaign.ends_on && choice("inside", "Bring them inside the dates")}
              {choice("extend", "Extend the campaign to cover them")}
            </div>
          )}
          <p className="hint">
            Inside the dates, a day already full gets extra posting times (the post goes out after the usual times that day). Posts already scheduled
            are scheduled again for their new day.
          </p>
        </div>
      )}
      {fit.extra.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">
            <span className="font-medium">{fit.extra.length} post{fit.extra.length === 1 ? "" : "s"} more than your posting times allow</span> on{" "}
            {range(fit.extra.map((p) => p.date))} (counting the other campaigns&apos; posts on those days).
          </p>
          {editable && (
            <div className="flex flex-wrap gap-2">
              {choice("keep", "Keep them: extra posting times those days")}
              {fit.after.length >= fit.extra.length && choice("after", `Move them after the campaign (${range(fit.after)})`)}
            </div>
          )}
          {fit.after.length >= fit.extra.length && (
            <p className="hint">Moving them after the campaign changes its end date to {day(fit.after[fit.after.length - 1])}.</p>
          )}
        </div>
      )}
    </div>
  );
}
