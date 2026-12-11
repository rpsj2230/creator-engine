import type { Metadata } from "next";
import { pillarOptions } from "@/lib/pillar-options";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { DetailNav, ListNavScope } from "@/components/detail-nav";
import { PostPreview } from "@/components/post-preview";
import { PostNoteFields, PostRowActions } from "@/components/post-row-actions";
import { attachAsset, createCampaignPost, deleteCampaign, detachAsset, planCampaignPosts, updateCampaign } from "@/app/campaign-actions";
import { requestIdeasAction } from "@/app/campaign-proposal-actions";
import { InPlaceBulkBar } from "@/components/in-place-bulk-bar";
import { CampaignFields } from "@/components/campaign-form";
import { InPlaceForm } from "@/components/in-place-form";
import { PlanCopyButton, ReplaceChoice } from "@/components/plan-copy";
import { CampaignStages } from "@/components/campaign-stages";
import { CampaignDatesPanel } from "@/components/campaign-dates-panel";
import { countStages } from "@/lib/campaigns/overview";
import { addIdeasFromChat } from "@/app/batch-actions";
import { Flash, type FlashParams } from "@/components/flash";
import { IdeasList, RadarList, SourcesList, type PanelIdea, type PanelItem, type PanelSource } from "@/components/research-panel";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { readAiTask } from "@/lib/ai-task";
import { isRunning } from "@/lib/ai-task-core";
import { AiTaskStatus } from "@/components/ai-task-status";
import { ASSET_KIND_LABEL, CAMPAIGN_STATUS_LABEL, campaignColor, type Campaign, type MediaAsset } from "@/lib/campaigns/types";
import { postStage, STAGE_LABEL, STAGE_TONE } from "@/lib/content/stage";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { CampaignCoverStyle } from "@/components/campaign-cover-style";
import { parsePresenter } from "@/lib/media/presenter-core";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Campaign" };
// "Generate ideas" keeps working after the page has answered.
export const maxDuration = 300;

type Post = { id: string; title: string; status: string; proposed_date: string | null; format?: string | null; video_asset_id?: string | null; render_status?: string | null; slide_asset_ids?: string[] | null; slides_status?: string | null };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const { id } = await params;
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  if (!(await tableReady(supabase, "campaigns"))) notFound();

  const [{ data: campaign }, { data: allCampaigns }] = await Promise.all([
    supabase.from("campaigns").select("*").eq("id", id).eq("brand_id", brand.id).maybeSingle(),
    // Previous / next, in the order of the Campaigns page (newest first).
    supabase.from("campaigns").select("id, name").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(300),
  ]);
  if (!campaign) notFound();
  const campaignNav = ((allCampaigns ?? []) as { id: string; name: string }[]).map((c) => ({ href: `/campaigns/${c.id}`, title: c.name }));
  const c = campaign as Campaign;
  const path = `/campaigns/${c.id}`;
  const ideasTask = await readAiTask(supabase, brand.id, "campaign_ideas", c.id);
  const ideasWorking = isRunning(ideasTask, new Date());

  const [pillarsR, postsR, attachedR, libraryR, sourcesR, ideasR] = await Promise.all([
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
    supabase.from("content_items").select("id, title, status, proposed_date, format, video_asset_id, render_status, slide_asset_ids, slides_status").eq("campaign_id", id).order("proposed_date", { nullsFirst: false }),
    supabase.from("campaign_assets").select("asset_id, media_assets(id, kind, title)").eq("campaign_id", id),
    supabase.from("media_assets").select("id, kind, title").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(200),
    supabase.from("research_sources").select("*").eq("brand_id", brand.id).eq("campaign_id", id).order("created_at"),
    supabase
      .from("ideas")
      .select("id, title, angle, origin, status, source_url, pillar_id, campaign_id")
      .eq("campaign_id", id)
      .neq("status", "rejected")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const failed = pillarsR.error ?? postsR.error ?? attachedR.error ?? libraryR.error ?? sourcesR.error ?? ideasR.error;
  if (failed) throw new Error(failed.message);

  const pillars = (pillarsR.data ?? []) as Pillar[];
  const posts = (postsR.data ?? []) as Post[];
  // Each post's stage (Video being made, Ready to schedule, Scheduled…) needs its channels.
  const approvedIds = posts.filter((p) => p.status === "approved" || p.status === "published").map((p) => p.id);
  const { data: jobRows } = approvedIds.length ? await supabase.from("publish_jobs").select("content_id, platform, status, scheduled_at, published_at, updated_at").in("content_id", approvedIds) : { data: [] };
  type JobRow = { content_id: string; platform: string; status: string; scheduled_at: string | null; published_at: string | null; updated_at: string | null };
  const jobsOf = new Map<string, JobRow[]>();
  for (const j of (jobRows ?? []) as JobRow[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  // Each post's time (published, or scheduled on its channels), and the
  // list in the order the posts go out: date, then time.
  const { postTime, timeText } = await import("@/lib/content/post-time");
  // The audience's time zone, as the posting schedule sets it.
  const zone = (await (await import("@/lib/social/queue-publishing")).brandSchedule(supabase, brand.id, brand.timezone)).timezone;
  const timeOfPost = (id: string) => postTime(jobsOf.get(id) ?? []);
  posts.sort((a, b) => (a.proposed_date ?? "9999").localeCompare(b.proposed_date ?? "9999") || (timeOfPost(a.id).at ?? "9999").localeCompare(timeOfPost(b.id).at ?? "9999"));
  const stageOf = (p: Post) => postStage(p, p.status === "approved" || p.status === "published" ? (jobsOf.get(p.id) ?? []) : undefined);
  const sources = (sourcesR.data ?? []) as PanelSource[];
  const ideas = (ideasR.data ?? []) as PanelIdea[];
  const attached = (attachedR.data ?? []).map((r) => (Array.isArray(r.media_assets) ? r.media_assets[0] : r.media_assets)).filter(Boolean) as Pick<MediaAsset, "id" | "kind" | "title">[];
  const attachedIds = new Set(attached.map((a) => a.id));
  const library = ((libraryR.data ?? []) as Pick<MediaAsset, "id" | "kind" | "title">[]).filter((a) => !attachedIds.has(a.id));

  let items: PanelItem[] = [];
  if (sources.length > 0) {
    const { data, error } = await supabase
      .from("research_items")
      .select("id, title, url, summary, published_at, source_id")
      .eq("brand_id", brand.id)
      .eq("dismissed", false)
      .in("source_id", sources.map((s) => s.id))
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(40);
    if (error) throw new Error(error.message);
    items = (data ?? []) as PanelItem[];
  }

  const editable = canEdit(brand.role);
  const usableIdeas = ideas.filter((i) => i.status === "new" || i.status === "shortlisted").length;
  // Posts made so far (rejected ones do not count), and how many more reach the target.
  const planned = posts.filter((p) => p.status !== "rejected").length;
  const target = c.target_count ?? null;
  const remaining = target ? Math.max(0, target - planned) : 0;
  const suggestedCount = Math.max(1, Math.min(60, remaining > 0 ? Math.min(remaining, usableIdeas || remaining) : Math.min(usableIdeas || 5, 10)));
  // Who plans and writes this campaign: the app's AI, or the owner in a free chat app.
  const { readCampaignWriting } = await import("@/lib/campaigns/writing");
  const writing = (await readCampaignWriting(supabase, brand.id)).get(c.id) ?? "app";
  const chat = writing === "chat" && brand.role === "owner";
  const { planningContext } = await import("@/lib/content/batch");
  const planning = chat ? await planningContext(supabase, brand).catch(() => null) : null;
  const unwritten = posts.filter((p) => p.status === "draft").length;
  const toApprove = posts.filter((p) => p.status === "ready_for_approval" || p.status === "needs_revision").length;
  // "Start again" in step 1 may replace the posts not approved yet.
  const replaceable = posts.filter((p) => p.status === "draft" || p.status === "in_review" || p.status === "ready_for_approval" || p.status === "needs_revision");
  const addCount = planned === 0 ? (target ?? 30) : Math.max(1, (target ?? planned) - planned) || 5;
  const replaceCount = Math.max(1, (target ?? planned) - (planned - replaceable.length));
  // Posts that do not fit the campaign's dates: the owner chooses (see the panel).
  const { campaignDates } = await import("@/lib/campaigns/calendar");
  const dateFit = await campaignDates(supabase, brand, { id: c.id, name: c.name, starts_on: c.starts_on, ends_on: c.ends_on }).catch(() => null);
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const dateRange = c.starts_on || c.ends_on ? `${c.starts_on ? fmt(c.starts_on) : "today"} – ${c.ends_on ? fmt(c.ends_on) : "30 days later"}` : "not set (posts are spread over the next 30 days)";
  // The style of this campaign's covers that show the owner: owner only, once the presenter is on.
  const coverKit = brand.role === "owner" ? (await supabase.from("brand_kits").select("identity, accent_color, background_color, text_color").eq("brand_id", brand.id).maybeSingle()).data : null;
  const kit = coverKit as { identity?: { presenter?: unknown } | null; accent_color?: string | null; background_color?: string | null; text_color?: string | null } | null;
  const presenter = kit ? parsePresenter(kit.identity?.presenter) : null;

  return (
    <div>
      <Link href="/campaigns" className="hint">← Campaigns</Link>
      <div className="mt-2">
        <DetailNav current={`/campaigns/${id}`} items={campaignNav} name="Campaigns" />
      </div>
      <div className="mb-4 mt-2 flex flex-wrap items-center gap-2">
        <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: campaignColor(c) }} title="This campaign's colour: its posts carry it on the Posts calendar" />
        <h1 className="text-2xl font-bold">{c.name}</h1>
        <span className="badge">{CAMPAIGN_STATUS_LABEL[c.status]}</span>
        <Link href={`/content?campaign=${c.id}`} className="btn-secondary ml-auto min-h-9">View on calendar</Link>
      </div>
      <Flash {...flash} />

      {/* Where the campaign stands, in one line. */}
      <div className="card mb-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <span><span className="text-muted">Dates:</span> <span className="font-medium">{dateRange}</span></span>
        <span><span className="text-muted">Target:</span> <span className="font-medium">{target ? `${target} posts` : "not set"}</span></span>
        <span><span className="text-muted">Posts made:</span> <span className="font-medium">{planned}{target ? ` of ${target}` : ""}</span></span>
        <span><span className="text-muted">Ideas waiting:</span> <span className="font-medium">{usableIdeas}</span></span>
        <span><span className="text-muted">New in the news radar:</span> <span className="font-medium">{items.length}</span></span>
        <div className="basis-full border-t border-border pt-2">
          {(() => {
            const { total, published, counts } = countStages(posts.map(stageOf), writing === "chat");
            return <CampaignStages counts={counts} total={total} published={published} target={target} />;
          })()}
        </div>
      </div>
      {dateFit && <CampaignDatesPanel fit={dateFit} editable={editable} />}
      <details className="card mb-6 text-sm">
        <summary className="cursor-pointer font-semibold">How this page works</summary>
        {chat ? (
          <>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li><span className="font-medium">Posts</span> are what goes out. This campaign is written by you with ChatGPT: its topics (step 1 below) and its scripts (step 2) come from ChatGPT, and the app checks each script.</li>
              <li><span className="font-medium">Your approval</span> comes next: you read and approve each script. Only then are its voice and video made; you watch the video and schedule it (or keep it on the Reserve shelf).</li>
              <li><span className="font-medium">Ideas</span> (optional) are one-line topics kept for later, for example from the news radar. “Make a post now” turns one into a post; it then gets its script from ChatGPT with the others.</li>
              <li><span className="font-medium">Settings</span> hold the brief, the dates, the target number of posts and who writes the campaign (the app&apos;s AI, or you with ChatGPT).</li>
            </ol>
            <p className="hint mt-2">So the path is: topics from ChatGPT → scripts from ChatGPT → you approve each script → voice and video are made → you watch and schedule → published.</p>
          </>
        ) : (
          <>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li><span className="font-medium">Posts</span> are what goes out. The app&apos;s AI writes and checks each one, then it waits for your approval of its script.</li>
              <li><span className="font-medium">Your approval</span> starts the voice and video. You then watch the video and schedule it (or keep it on the Reserve shelf).</li>
              <li><span className="font-medium">Ideas</span> are one-line topics, each waiting to become one post. The AI suggests them; you can add your own. “Turn ideas into posts” makes them posts.</li>
              <li><span className="font-medium">The news radar</span> (optional) lists new articles on topics this campaign follows. “Save as idea” turns one into an idea.</li>
              <li><span className="font-medium">Settings</span> hold the brief, the dates, the target number of posts and who writes the campaign. The target is only a goal: step 1 offers to make the posts still missing to reach it.</li>
            </ol>
            <p className="hint mt-2">So the path is: news (optional) → ideas → posts written by the AI → you approve each script → voice and video are made → you watch and schedule → published.</p>
          </>
        )}
      </details>

      {chat && (
        <section className="card mb-6 border-accent">
          <h2 className="mb-1 text-lg font-semibold">Write this campaign with ChatGPT</h2>
          <p className="hint mb-3">
            Free: copy a prompt into ChatGPT (or Gemini, Claude, Copilot), paste its reply back here. The app does the rest: dates, checks, voice and
            video. Nothing is published before you approve it.
          </p>
          {/* Where the campaign stands: the next step is marked. */}
          <ol className="mb-4 grid gap-2 sm:grid-cols-3">
            {[
              { n: 1, title: "Get the topics", state: planned > 0 ? `Done: ${planned} post${planned === 1 ? "" : "s"} created` : "To do", done: planned > 0, next: planned === 0 },
              { n: 2, title: "Get the scripts", state: planned === 0 ? "After step 1" : unwritten > 0 ? `${unwritten} of ${planned} still need a script` : "Done: every post has its script", done: planned > 0 && unwritten === 0, next: planned > 0 && unwritten > 0 },
              { n: 3, title: "Approve, then the video is made", state: toApprove > 0 ? `${toApprove} waiting for your approval` : planned > 0 && unwritten === 0 ? "Nothing waiting" : "After step 2", done: false, next: unwritten === 0 && toApprove > 0 },
            ].map((step) => (
              <li key={step.n} className={`rounded-lg border px-3 py-2 text-sm ${step.next ? "border-accent bg-accent/5" : "border-border"}`}>
                <p className="font-semibold">
                  {step.done ? "✓ " : `${step.n}. `}
                  {step.title}
                  {step.next && <span className="badge ml-2 border-accent text-accent">Next</span>}
                </p>
                <p className="hint">{step.state}</p>
              </li>
            ))}
          </ol>

          {planned > 0 && unwritten > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-accent px-3 py-3">
              <p className="min-w-0 flex-1 text-sm">
                <span className="font-semibold">Next: get the scripts.</span> The app does not write them for this campaign: press the button, copy each prompt
                (5 posts each) into ChatGPT and paste the reply back. Each script also brings the search phrases that pick its video&apos;s pictures, so
                there is nothing to choose by hand. Until then the app&apos;s AI only steps in 2 days before a post&apos;s date (Settings).
              </p>
              <Link href={`/content/batch?campaign=${c.id}`} className="btn min-h-9">Get the scripts</Link>
            </div>
          )}
          {toApprove > 0 && (
            <p className="hint mb-2">
              Want new scripts for posts not yet approved (for example to get the video search phrases)?{" "}
              <Link href={`/content/batch?campaign=${c.id}&again=1`} className="text-accent hover:underline">Get the scripts again</Link>.
            </p>
          )}
          {toApprove > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-3">
              <p className="min-w-0 flex-1 text-sm">
                <span className="font-semibold">{toApprove} script{toApprove === 1 ? "" : "s"} ready for your approval.</span> Read each one under the list below
                (Preview script and video) and press Approve on it, or tick several and press Approve selected. Approving here or in Needs me is the
                same. Each video is then made from its script, and you schedule it after watching.
              </p>
              <a href="#posts" className="btn-secondary min-h-9">Go to the posts</a>
            </div>
          )}

          {planning && (
            <details className="rounded-lg border border-border px-3 py-2" open={planned === 0}>
              <summary className="cursor-pointer text-sm font-semibold">{planned === 0 ? "Step 1 · Get the topics" : replaceable.length > 0 ? "Get the topics again: add more, or start again" : "Add more topics (optional)"}</summary>
              <InPlaceForm action={addIdeasFromChat} className="mt-3 space-y-3" submitLabel="Create the posts" resetOnSuccess>
                <input type="hidden" name="campaign_id" value={c.id} />
                <input type="hidden" name="name" value={c.name} />
                <input type="hidden" name="from" value={c.starts_on ?? new Date().toISOString().slice(0, 10)} />
                <input type="hidden" name="to" value={c.ends_on ?? new Date(Date.now() + 29 * 86_400_000).toISOString().slice(0, 10)} />
                <input type="hidden" name="brief" value={[c.objective, c.brief].filter(Boolean).join(". ")} />
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  <li>
                    Choose how many posts{planned > 0 && replaceable.length > 0 ? " (tick Start again below to replace the posts not approved yet instead of adding)" : ""}, then
                    press <span className="font-medium">Copy the topics prompt</span>.
                  </li>
                  <li>Paste it into a new chat in ChatGPT and send it.</li>
                  <li>Copy ChatGPT&apos;s whole reply, paste it in the box below, and press <span className="font-medium">Create the posts</span>.</li>
                </ol>
                {planned > 0 && replaceable.length > 0 && <ReplaceChoice replaceable={replaceable.length} addCount={addCount} replaceCount={replaceCount} />}
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="label" htmlFor="plan_count">How many posts</label>
                    <input className="input w-28" type="number" id="plan_count" name="count" min={1} max={90} defaultValue={addCount} />
                  </div>
                  <PlanCopyButton context={planning.context} pillars={planning.pillars.map((p) => p.name)} recent={planning.recent} replaceTitles={replaceable.map((p) => p.title)} events={planning.events} seriesTitles={planning.seriesTitles} />
                </div>
                <div>
                  <label className="label" htmlFor="plan_ideas">ChatGPT&apos;s reply (the list of topics)</label>
                  <textarea className="input font-mono text-xs" id="plan_ideas" name="ideas" rows={5} placeholder='Paste the whole reply here. It looks like: [{"title": "…", "angle": "…", "format": "short_video", "pillar": "…"}]' required />
                </div>
                <p className="hint">
                  The prompt already contains this campaign&apos;s name, dates and brief, and your past posts so none is repeated. Each topic becomes a post on your
                  calendar between the campaign&apos;s dates (at most your posting times a day).
                </p>
              </InPlaceForm>
            </details>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-8">
          <section>
            <h2 id="posts" className="mb-1 scroll-mt-4 text-lg font-semibold">1. Posts in this campaign ({planned}{target ? ` of ${target}` : ""})</h2>
            <p className="hint mb-3">
              {chat
                ? "What will be published. Each post gets its script from ChatGPT (above), waits for your approval, then its voice and video are made."
                : "What will be published. Each post is written and checked by the AI, then waits for your approval of its script; its voice and video are made after you approve."}
            </p>
            {editable && (
              <div className="card mb-3 space-y-3">
                {!chat && <form action={planCampaignPosts} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={c.id} />
                  <div>
                    <label className="label" htmlFor="count">Make more posts from ideas</label>
                    <input className="input w-28" id="count" name="count" type="number" min={1} max={60} defaultValue={suggestedCount} />
                  </div>
                  <button className="btn" disabled={usableIdeas === 0}>Turn ideas into posts</button>
                  <p className="hint w-full">
                    {usableIdeas === 0
                      ? "No ideas are waiting. Get some in step 2 first."
                      : `${usableIdeas} idea${usableIdeas === 1 ? "" : "s"} waiting. Shortlisted ideas go first. The posts are spread over the campaign's dates (several a day when there are more posts than days, each at its own posting time) and writing starts at once.${remaining > 0 ? ` ${remaining} more reach the target of ${target}.` : target ? " The target is reached; you can still make more." : ""}`}
                  </p>
                </form>}
                <form action={createCampaignPost} className={`flex flex-wrap items-end gap-2 ${chat ? "" : "border-t border-border pt-3"}`}>
                  <input type="hidden" name="campaign_id" value={c.id} />
                  <div className="min-w-56 flex-1">
                    <label className="label" htmlFor="title">Or add one post with your own title</label>
                    <input className="input" id="title" name="title" required minLength={3} maxLength={200} placeholder="e.g. 3 money mistakes I made in my first year abroad" />
                  </div>
                  <div className="w-44">
                    <label className="label" htmlFor="pillar_post">Pillar</label>
                    <select className="input" id="pillar_post" name="pillar_id" defaultValue="">
                      <option value="">No pillar</option>
                      {pillarOptions(pillars).map(({ pillar: p, sub }) => (
<option key={p.id} value={p.id}>{sub ? `— ${p.name}` : p.name}</option>
                      ))}
                    </select>
                  </div>
                  <button className="btn-secondary">Add post</button>
                  <p className="hint w-full">
                    {chat
                      ? "It gets its script from ChatGPT with the others (Get the scripts); you can change the words before approving."
                      : "The AI writes it from your title; you can change the words before approving."}
                  </p>
                </form>
              </div>
            )}
            {posts.length === 0 ? (
              <p className="hint card">No posts in this campaign yet.</p>
            ) : (
              <form>
                <input type="hidden" name="back" value={path} />
                {editable && <InPlaceBulkBar actions={brand.role === "owner" ? ["approve", "schedule", "reject", "delete"] : ["delete"]} primary={brand.role === "owner" ? "approve" : undefined} />}
                <ListNavScope name={`Campaign · ${String(campaign.name ?? "")}`} items={posts.map((p) => ({ href: `/content/${p.id}`, title: p.title }))}>
                <ul className="space-y-2">
                  {posts.map((p) => (
                    <li key={p.id} className="card flex flex-wrap items-center gap-3">
                      {editable && <input type="checkbox" name="ids" value={p.id} data-stage={stageOf(p)} disabled={p.status === "published"} aria-label={`Select ${p.title}`} title={p.status === "published" ? "Published posts cannot be removed here" : undefined} />}
                      <Link href={`/content/${p.id}?from=campaign-${id}`} className="min-w-0 flex-1 font-medium hover:underline">{p.title}</Link>
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        {p.proposed_date && (
                          <span className="hint">
                            {new Date(`${p.proposed_date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
                            {timeOfPost(p.id).at ? ` · ${timeText(timeOfPost(p.id), zone)}` : ""}
                          </span>
                        )}
                        {p.format && FORMAT_LABEL[p.format] && <span className="badge">{FORMAT_LABEL[p.format]}</span>}
                        {chat && p.status === "draft" ? (
                          <span className="badge border-warn text-warn">Needs a script</span>
                        ) : (
                          <span className={`badge ${STAGE_TONE[stageOf(p)] ?? ""}`}>{STAGE_LABEL[stageOf(p)]}</span>
                        )}
                      </span>
                      {brand.role === "owner" && (p.status === "ready_for_approval" || p.status === "needs_revision") && (
                        <div className="basis-full">
                          <PostRowActions id={p.id} from={`campaign-${id}`} approve approveLabel={p.status === "needs_revision" ? "Approve as it is" : "Approve"} rewrite rewriteLabel={p.status === "needs_revision" ? "Let AI fix" : "Rewrite"} reject />
                        </div>
                      )}
                      <PostPreview id={p.id} label="Preview script and video" stamp={`${p.status}`}>
                        {brand.role === "owner" && (p.status === "ready_for_approval" || p.status === "needs_revision") ? <PostNoteFields id={p.id} rewrite reject /> : null}
                      </PostPreview>
                    </li>
                  ))}
                </ul>
                </ListNavScope>
              </form>
            )}
          </section>

          <section>
            <h2 className="mb-1 text-lg font-semibold">2. Ideas ({usableIdeas} waiting)</h2>
            <p className="hint mb-3">
              {chat
                ? "Optional: one-line topics kept for later. “Make a post now” turns one into a post; it then gets its script from ChatGPT with the others."
                : "One-line topics, each waiting to become one post in step 1. “Make a post now” turns a single idea into a post at once."}
            </p>
            {editable && !chat && (
              <form action={requestIdeasAction} className="card mb-3 flex flex-wrap items-center justify-between gap-3">
                <input type="hidden" name="campaign_id" value={c.id} />
                <div>
                  <h3 className="font-semibold">Get more ideas from the AI</h3>
                  <p className="hint">Adds 8 to 15 new ideas from the brief, the news radar and this campaign&apos;s media. It makes ideas only; step 1 turns them into posts.</p>
                </div>
                <button className="btn-secondary" disabled={ideasWorking}>{ideasWorking ? "The AI is working…" : "Get more ideas"}</button>
              </form>
            )}
            <div className="mb-3">
              <AiTaskStatus task={ideasTask} />
            </div>
            <IdeasList ideas={ideas} pillars={pillars} back={path} campaignId={c.id} editable={editable} empty={chat ? "No ideas kept. You can save an article from the news radar, or add your own." : "No ideas yet. Press Get more ideas, save an article from the news radar, or add your own."} />
          </section>

          <section>
            <h2 className="mb-1 text-lg font-semibold">3. News radar ({items.length} new) <span className="text-sm font-normal text-muted">optional</span></h2>
            <p className="hint mb-3">New articles on the topics this campaign follows. Save the useful ones as ideas; dismiss the rest. Brand-wide news is in Brand Brain → Research.</p>
            <RadarList items={items} sources={sources} back={path} editable={editable} />
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold">Topics and feeds this campaign follows ({sources.length})</summary>
              <div className="mt-3">
                <SourcesList sources={sources} pillars={pillars} back={path} campaignId={c.id} editable={editable} />
              </div>
            </details>
          </section>

          {editable && (
            <section>
              <h2 className="mb-1 text-lg font-semibold">4. Campaign settings</h2>
              <p className="hint mb-3">The brief the AI writes from, the dates posts are spread over, the target number of posts{kit && presenter?.enabled ? " and the style of the covers that show you" : ""}.</p>
              <details className="card">
                <summary className="cursor-pointer text-sm font-semibold">Edit the brief, dates and target</summary>
                <form action={updateCampaign} className="mt-3 space-y-4">
                  <input type="hidden" name="id" value={c.id} />
                  <CampaignFields campaign={c} pillars={pillars} writing={writing} />
                  <div className="flex items-center justify-between">
                    <button className="btn">Save</button>
                  </div>
                </form>
              </details>
              {kit && presenter?.enabled && (
                <CampaignCoverStyle campaignId={c.id} presenter={presenter} colors={{ accent: kit.accent_color ?? null, background: kit.background_color ?? null, text: kit.text_color ?? null }} />
              )}
              <form action={deleteCampaign} className="mt-2">
                <input type="hidden" name="id" value={c.id} />
                <button className="text-sm font-medium text-danger">Delete campaign (posts are kept)</button>
              </form>
            </section>
          )}
        </div>

        <aside>
          <h2 className="mb-2 text-lg font-semibold">Your own photos and clips ({attached.length})</h2>
          <p className="hint mb-2">
            Optional. Leave it empty and every video still gets its pictures by itself: when the video is made, each scene gets a stock clip
            {chat ? " searched with the phrases ChatGPT gives with each script" : " chosen from what the scene says"}, and photos of yours in the media
            library that fit a post are used too. Add something here only if this campaign must use it: it goes first, in the posts it fits best.
          </p>
          <div className="card">
            {attached.length === 0 ? (
              <p className="hint">None pinned: pictures are picked by themselves.</p>
            ) : (
              <ul className="mb-3 space-y-1">
                {attached.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate"><span className="badge mr-1">{ASSET_KIND_LABEL[a.kind]}</span>{a.title}</span>
                    {editable && (
                      <form action={detachAsset}>
                        <input type="hidden" name="campaign_id" value={c.id} />
                        <input type="hidden" name="asset_id" value={a.id} />
                        <button className="text-xs text-danger">Remove</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <details>
                <summary className="cursor-pointer text-sm font-medium">Add from the library ({library.length})</summary>
                {library.length === 0 ? (
                  <p className="hint mt-2">Everything is attached, or the library is empty. <Link href="/brain/media" className="text-accent">Open the library</Link>.</p>
                ) : (
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {library.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate"><span className="badge mr-1">{ASSET_KIND_LABEL[a.kind]}</span>{a.title}</span>
                        <form action={attachAsset}>
                          <input type="hidden" name="campaign_id" value={c.id} />
                          <input type="hidden" name="asset_id" value={a.id} />
                          <button className="text-xs font-medium text-accent">Add</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
          </div>
          <Link href="/brain/media" className="btn-secondary mt-3 w-full">Open Brand Brain media</Link>
        </aside>
      </div>
    </div>
  );
}
