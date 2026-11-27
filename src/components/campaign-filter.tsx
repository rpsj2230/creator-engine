"use client";

import { useRouter } from "next/navigation";

export type CampaignOption = { id: string; name: string; color: string; count: number; current: boolean };

// One compact control to show the posts of one campaign, however many
// campaigns there are: those with posts this month first (with how many),
// then the others. Choosing one opens it at once.
export function CampaignFilter({ options, selected, hrefFor, singleCount }: { options: CampaignOption[]; selected: string | null; hrefFor: Record<string, string>; singleCount?: number }) {
  const router = useRouter();
  const withPosts = options.filter((o) => o.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const running = options.filter((o) => o.count === 0 && o.current).sort((a, b) => a.name.localeCompare(b.name));
  const others = options.filter((o) => o.count === 0 && !o.current).sort((a, b) => a.name.localeCompare(b.name));
  const chosen = options.find((o) => o.id === selected);
  const short = (name: string) => (name.length > 70 ? `${name.slice(0, 67)}…` : name);

  return (
    <div className="flex min-w-0 max-w-full items-center gap-2">
      <label htmlFor="campaign_filter" className="shrink-0 text-sm font-medium">
        Campaign
      </label>
      {chosen && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: chosen.color }} aria-hidden="true" />}
      <select
        id="campaign_filter"
        className="input h-9 min-w-0 max-w-md py-1.5"
        value={selected ?? ""}
        onChange={(e) => router.push(hrefFor[e.currentTarget.value] ?? hrefFor[""])}
      >
        <option value="">All posts</option>
        {hrefFor.none && <option value="none">Not in a campaign: single posts{singleCount !== undefined ? ` (${singleCount})` : ""}</option>}
        {withPosts.length > 0 && (
          <optgroup label="With posts this month">
            {withPosts.map((o) => (
              <option key={o.id} value={o.id}>
                {short(o.name)} ({o.count})
              </option>
            ))}
          </optgroup>
        )}
        {running.length > 0 && (
          <optgroup label="Running, no posts this month">
            {running.map((o) => (
              <option key={o.id} value={o.id}>
                {short(o.name)}
              </option>
            ))}
          </optgroup>
        )}
        {others.length > 0 && (
          <optgroup label="Other campaigns">
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {short(o.name)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );
}
