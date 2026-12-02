import Link from "@/components/app-link";
import { getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { readDashboard } from "@/lib/dashboard";
import { STAGE_DOT, STAGE_LABEL, type Stage } from "@/lib/content/stage";
import { CampaignStages } from "@/components/campaign-stages";
import { AgendaPanel } from "@/components/agenda-panel";
import { zoneLabel } from "@/lib/content/posting-schedule";
import { PLATFORM_LABEL, isSocialPlatform } from "@/lib/social/core";

// The daily overview: what needs the owner, the coming week's posting times,
// where this month's posts are, the running campaigns, the content mix, how
// production is going, and what went out last. Brand setup is folded away.

// Where each point of the flow opens in Posts (this month's list).
const STAGE_LINK: Record<string, string> = {
  needs_script: "/content?view=list&stage=needs_script",
  writing: "/content?view=list&stage=writing",
  needs_revision: "/content?view=list&stage=needs_revision",
  awaiting: "/content?view=list&stage=ready_for_approval",
  building: "/content?view=list&stage=building",
  ready: "/content?view=list&stage=ready_to_schedule",
  reserve: "/content/reserve",
  scheduled: "/content?view=list&stage=scheduled",
  failed: "/content?view=list&stage=scheduled",
  published: "/content?view=list&stage=published",
};

const LEGEND: Stage[] = ["draft", "ready_for_approval", "building", "ready_to_schedule", "scheduled", "published"];

function Tile({ label, value, note, href, tone = "" }: { label: string; value: string; note?: string; href: string; tone?: string }) {
  return (
    <Link href={href} className={`card block transition hover:border-accent ${tone}`}>
      <p className="hint">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {note && <p className="hint">{note}</p>}
    </Link>
  );
}

export default async function DashboardPage() {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const user = await getUser();
  const [d, agenda, learned] = await Promise.all([
    readDashboard(supabase, brand, user.id),
    (await import("@/lib/content/agenda")).readAgenda(supabase, brand),
    import("@/lib/social/results").then((m) => m.readLearning(supabase, brand.id)).catch(() => null),
  ]);
  const diff = d.published.thisMonth - d.published.lastMonth;
  const time = (iso: string) => new Date(iso).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{brand.name}</h1>
        <Link href="/content/new" className="btn min-h-9 px-3" title="One post on its own; a campaign is optional">
          + New post
        </Link>
      </div>
      {brand.description && <p className="hint mt-1">{brand.description}</p>}

      {!d.setup.constitution.startsWith("Version") && (
        <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 border-accent">
          <p className="text-sm">
            <span className="font-semibold">Next step:</span> {d.setup.constitution.startsWith("Proposed") ? "review and approve the Brand Constitution proposal." : "finish Brand Discovery so a Brand Constitution can be proposed."}
          </p>
          <Link href={d.setup.constitution.startsWith("Proposed") ? "/brain" : "/discovery"} className="btn">Continue</Link>
        </div>
      )}

      {/* 1. Today at a glance */}
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Needs you" value={String(d.needsYou)} note={d.needsYou ? "items waiting in Needs me" : "nothing waiting"} href="/needs-me" tone={d.needsYou ? "border-warn" : ""} />
        <Tile label="Alerts" value={String(d.alerts)} note={d.alerts ? "unread: something broke or is due" : "nothing broken, nothing due"} href="/notifications" tone={d.alerts ? "border-danger" : ""} />
        <Tile label="Next 7 days" value={`${d.week.filled} / ${d.week.available}`} note={d.week.empty ? `posting times filled · ${d.week.empty} empty` : "every posting time filled"} href="/content" tone={d.week.empty ? "border-warn" : ""} />
        <Tile
          label="Published this month"
          value={String(d.published.thisMonth)}
          note={`${diff >= 0 ? "+" : ""}${diff} on last month (${d.published.lastMonth})`}
          href="/content?view=published"
        />
      </div>

      {/* Today and tomorrow: each post's time and channels */}
      <div className="mt-6">
        <AgendaPanel days={agenda.days} zone={agenda.zone} zoneName={zoneLabel(agenda.zone)} folded />
      </div>

      {/* 2. The next 7 days */}
      <section className="card mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Next 7 days</h2>
          <Link href="/content/reserve" className="text-sm text-accent hover:underline">
            Reserve shelf: {d.reserveReady} ready
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {d.days.map((day) => {
            const empty = Math.max(0, day.capacity - day.posts.length);
            const extra = Math.max(0, day.posts.length - day.capacity);
            return (
              <Link key={day.date} href={`/content?month=${day.date.slice(0, 7)}`} className={`rounded-lg border px-2 py-2 hover:border-accent ${empty > 0 ? "border-warn" : "border-border"}`}>
                <p className="text-xs font-semibold">{day.label}</p>
                <p className="hint text-xs">
                  {day.capacity === 0 ? "No posting" : `${Math.min(day.posts.length, day.capacity)} of ${day.capacity}`}
                  {extra > 0 ? ` +${extra} extra` : ""}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {day.posts.map((p) => (
                    <span key={p.id} className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: STAGE_DOT[p.stage] }} title={`${p.title} · ${STAGE_LABEL[p.stage]}`} />
                  ))}
                  {Array.from({ length: empty }, (_, i) => (
                    <span key={`e${i}`} className="h-2.5 w-2.5 rounded-full border border-dashed border-warn" title="Empty posting time" />
                  ))}
                </div>
              </Link>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {LEGEND.map((s) => (
            <span key={s} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STAGE_DOT[s] }} />
              {STAGE_LABEL[s]}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full border border-dashed border-warn" />
            Empty posting time
          </span>
        </div>
      </section>

      {/* 3. This month's pipeline */}
      <section className="card mt-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">This month&apos;s posts ({d.pipelineTotal})</h2>
          <Link href="/content/overview" className="text-sm text-accent hover:underline">All time overview</Link>
        </div>
        {d.pipelineTotal === 0 ? (
          <p className="hint">No posts planned this month yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {d.pipeline
              .filter((s) => s.count > 0)
              .map((s) => (
                <li key={s.key}>
                  <Link href={STAGE_LINK[s.key] ?? "/content"} className={`badge hover:border-accent ${s.tone}`}>
                    <span className="mr-1 font-semibold">{s.count}</span>
                    {s.label}
                  </Link>
                </li>
              ))}
          </ul>
        )}
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {/* 4. Running campaigns */}
        <section className="card">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-semibold">Running campaigns</h2>
            <Link href="/campaigns" className="text-sm text-accent hover:underline">All campaigns</Link>
          </div>
          {d.campaigns.length === 0 ? (
            <p className="hint">No campaign is running today.</p>
          ) : (
            <ul className="space-y-4">
              {d.campaigns.map((c) => (
                <li key={c.id} className="border-l-4 pl-3" style={{ borderColor: c.color ?? "var(--border)" }}>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <Link href={`/campaigns/${c.id}`} className="min-w-0 flex-1 font-medium hover:underline">{c.name}</Link>
                    <span className="hint text-xs">{c.timing}</span>
                    {c.needsYou > 0 && <span className="badge border-warn text-xs text-warn">{c.needsYou} need you</span>}
                  </div>
                  <div className="mt-1.5">
                    <CampaignStages counts={c.counts} total={c.total} published={c.published} target={c.target} compact />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 5. Content mix: this month against the target */}
        <section className="card">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-semibold">Content mix this month</h2>
            <Link href="/brain/pillars" className="text-sm text-accent hover:underline">Targets</Link>
          </div>
          {d.mix.length === 0 ? (
            <p className="hint">No approved content pillars yet.</p>
          ) : (
            <ul className="space-y-3">
              {d.mix.map((m) => (
                <li key={m.id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span>{m.name}</span>
                    <span>
                      <span className={`font-semibold ${Math.abs(m.actual - m.target) > 15 ? "text-warn" : ""}`}>{m.actual}%</span>
                      <span className="text-muted"> · target {m.target}%</span>
                    </span>
                  </div>
                  <div className="relative h-2 rounded-full bg-surface-2">
                    <div className="h-2 rounded-full bg-accent" style={{ width: `${Math.min(100, m.actual)}%` }} />
                    <div className="absolute top-[-3px] h-3.5 w-0.5 bg-text" style={{ left: `${Math.min(100, m.target)}%` }} title={`Target ${m.target}%`} />
                  </div>
                </li>
              ))}
              <li className="hint text-xs">Bar: share of this month&apos;s {d.mixTotal} posts. Line: the target.</li>
            </ul>
          )}
        </section>
      </div>

      {/* 6. Production health */}
      <section className="card mt-6">
        <h2 className="mb-3 font-semibold">Production</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="hint">Videos made this week</p>
            <p className="mt-1 text-xl font-bold">{d.production.videosMade}</p>
            <p className={`text-sm ${d.production.videosFailed ? "text-danger" : "text-muted"}`}>{d.production.videosFailed} failed</p>
          </div>
          <div>
            <p className="hint">Approval to finished video</p>
            <p className="mt-1 text-xl font-bold">{d.production.avgHours === null ? "–" : d.production.avgHours < 1 ? `${Math.round(d.production.avgHours * 60)} min` : `${d.production.avgHours} h`}</p>
            <p className="text-sm text-muted">on average this week</p>
          </div>
          <div>
            <p className="hint">Who wrote the posts (30 days)</p>
            {d.production.writers.length === 0 ? (
              <p className="mt-1 text-sm text-muted">Nothing written yet.</p>
            ) : (
              <ul className="mt-1 space-y-0.5 text-sm">
                {d.production.writers.map((w) => (
                  <li key={w.label} className="flex justify-between gap-2">
                    <span>{w.label}</span>
                    <span className="font-semibold">{w.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="hint">AI today</p>
            <p className="mt-1 text-xl font-bold">{d.production.aiCalls} calls</p>
            <p className="text-sm text-muted">
              {d.production.aiFailed} failed · US${d.production.aiCost.toFixed(2)}
            </p>
            {(d.production.resting.length > 0 || d.production.restingModels > 0) && (
              <p className="text-sm text-warn">
                Resting: {[...d.production.resting, ...(d.production.restingModels ? [`${d.production.restingModels} model${d.production.restingModels === 1 ? "" : "s"}`] : [])].join(", ")}
              </p>
            )}
            <Link href="/ai" className="text-sm text-accent hover:underline">AI Gateway</Link>
          </div>
        </div>
      </section>

      {/* 7. Recently published */}
      <section className="card mt-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">Recently published</h2>
          <Link href="/content?view=published" className="text-sm text-accent hover:underline">All published</Link>
        </div>
        {d.recent.length === 0 ? (
          <p className="hint">Nothing published in the last two months.</p>
        ) : (
          <ul className="space-y-2">
            {d.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <Link href={`/content/${r.id}`} className="min-w-0 flex-1 font-medium hover:underline">{r.title}</Link>
                <span className="hint">{r.at ? time(r.at) : ""}</span>
                <span className="flex flex-wrap gap-2">
                  {r.channels.map((c) =>
                    c.url ? (
                      <a key={c.platform} href={c.url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                        {isSocialPlatform(c.platform) ? PLATFORM_LABEL[c.platform] : c.platform} ↗
                      </a>
                    ) : (
                      <span key={c.platform} className="text-muted">{isSocialPlatform(c.platform) ? PLATFORM_LABEL[c.platform] : c.platform}</span>
                    ),
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 7b. What the results teach (learning from results) */}
      {learned && (
        <section className="card mt-6">
          <h2 className="font-semibold">What your viewers watch longest</h2>
          {!learned.learning.ready ? (
            <p className="hint mt-1">
              Learning starts once 5 published videos have results from YouTube or Instagram ({learned.learning.posts} so far). From then on, the openings,
              topics, series and lengths that hold viewers longest shape every new plan and script, written by the app or with ChatGPT.
            </p>
          ) : (
            <div className="mt-2 space-y-2 text-sm">
              <p className="hint">From the results of {learned.learning.posts} published posts. Every new plan and script follows these patterns.</p>
              <ol className="list-decimal space-y-1 pl-5">
                {learned.learning.top.slice(0, 3).map((t) => (
                  <li key={t.title}>
                    “{t.hook.slice(0, 110)}”<span className="text-muted"> · {t.title}{t.watched !== null ? ` · ${t.watched}% watched` : ""} · {t.views.toLocaleString("en-SG")} views</span>
                  </li>
                ))}
              </ol>
              <p>
                {learned.learning.styles[0] ? <>Best hook style: <strong>{learned.learning.styles[0].name}</strong>. </> : null}
                {learned.learning.pillars[0] ? <>Topic viewers stay for: <strong>{learned.learning.pillars[0].name}</strong>. </> : null}
                {learned.learning.bestLength ? <>Best length: <strong>{learned.learning.bestLength}</strong>.</> : null}
              </p>
            </div>
          )}
        </section>
      )}

      {/* 8. Brand setup, folded */}
      <details className="card mt-6 text-sm">
        <summary className="cursor-pointer">
          <span className="font-semibold">Brand setup</span>
          <span className="text-muted">
            {" "}
            · Discovery {d.setup.discovery.answered}/{d.setup.discovery.total} · Constitution: {d.setup.constitution} · {d.setup.knowledge} personal facts
            {d.setup.todos > 0 ? ` · ${d.setup.todos} to-do${d.setup.todos === 1 ? "" : "s"}` : ""}
          </span>
        </summary>
        <ul className="mt-3 space-y-1">
          <li><Link href="/discovery" className="text-accent hover:underline">Brand Discovery</Link>: {d.setup.discovery.answered} of {d.setup.discovery.total} questions answered.</li>
          <li><Link href="/brain" className="text-accent hover:underline">Brand Constitution</Link>: {d.setup.constitution}.</li>
          <li><Link href="/brain/knowledge" className="text-accent hover:underline">Personal knowledge</Link>: {d.setup.knowledge} facts.</li>
          <li><Link href="/todo" className="text-accent hover:underline">To-do</Link>: {d.setup.todos ? `${d.setup.todos} open` : "nothing open"}.</li>
        </ul>
      </details>
    </div>
  );
}
