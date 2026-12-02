import Link from "@/components/app-link";
import type { AgendaDay } from "@/lib/content/agenda";
import { clock, timeText } from "@/lib/content/post-time";
import { STAGE_LABEL, STAGE_TONE } from "@/lib/content/stage";
import { PLATFORM_LABEL, isSocialPlatform } from "@/lib/social/core";

const CHANNEL_STATE: Record<string, { text: string; tone: string }> = {
  published: { text: "✓", tone: "text-ok" },
  queued: { text: "scheduled", tone: "text-muted" },
  publishing: { text: "going out now", tone: "text-accent" },
  failed: { text: "failed", tone: "text-danger" },
  canceled: { text: "cancelled", tone: "text-muted" },
};

// Today's and tomorrow's posts in the order they go out: the time, the post,
// where it is in the flow, and each channel's state.
// `folded`: shown as one summary line until opened (on pages where it is not the main thing).
export function AgendaPanel({ days, zone, zoneName, folded = false }: { days: AgendaDay[]; zone: string; zoneName: string; folded?: boolean }) {
  const summary = days
    .map((d) => {
      const published = d.posts.filter((p) => p.time.kind === "published").length;
      const scheduled = d.posts.filter((p) => p.time.kind === "scheduled").length;
      const other = d.posts.length - published - scheduled;
      const parts = [published ? `${published} published` : "", scheduled ? `${scheduled} scheduled` : "", other ? `${other} not scheduled yet` : ""].filter(Boolean);
      return `${d.label.split(" ")[0]}: ${parts.join(", ") || "nothing"}`;
    })
    .join(" · ");
  const body = (
    <>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        {days.map((day) => (
          <div key={day.date}>
            <p className="mb-1.5 text-sm font-semibold">{day.label}</p>
            {day.posts.length === 0 ? (
              <p className="hint text-sm">Nothing planned.</p>
            ) : (
              <ul className="space-y-1.5">
                {day.posts.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                    <span className={`w-28 shrink-0 tabular-nums ${p.time.kind === "published" ? "text-ok" : p.time.kind === "scheduled" ? "font-semibold" : "text-muted"}`}>
                      {timeText(p.time, zone) || "No time yet"}
                    </span>
                    <Link href={`/content/${p.id}`} className="min-w-0 flex-1 hover:underline">{p.title}</Link>
                    <span className={`badge text-xs ${STAGE_TONE[p.stage] ?? ""}`}>{STAGE_LABEL[p.stage]}</span>
                    {p.channels.length > 0 && (
                      <span className="basis-full pl-[7.5rem] text-xs">
                        {p.channels.map((c, i) => {
                          const state = CHANNEL_STATE[c.status] ?? { text: c.status, tone: "text-muted" };
                          return (
                            <span key={c.platform} className={state.tone}>
                              {i > 0 ? " · " : ""}
                              {isSocialPlatform(c.platform) ? PLATFORM_LABEL[c.platform] : c.platform} {state.text}
                              {c.at && c.status === "queued" ? ` ${clock(c.at, zone)}` : ""}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      <p className="hint mt-3 text-xs">
        A bold time is scheduled on the channels. “About” is the planned posting time of a post not scheduled yet (approve it, and schedule it after
        watching). Green: already published.
      </p>
    </>
  );
  return (
    <details className="card mb-6" open={!folded}>
      <summary className="cursor-pointer">
        <span className="font-semibold">Today and tomorrow</span>
        <span className="hint"> · {summary} · times in {zoneName}</span>
      </summary>
      {body}
    </details>
  );
}
