import type { Metadata } from "next";
import Link from "@/components/app-link";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { postStage, STAGE_LABEL, STAGE_TONE, type Stage } from "@/lib/content/stage";
import { PostPreview } from "@/components/post-preview";
import { PostNoteFields, PostRowActions } from "@/components/post-row-actions";
import { ListNavScope } from "@/components/detail-nav";
import { createClient } from "@/lib/supabase/server";
import { readKeeper } from "@/lib/content/keeper";
import { canEdit } from "@/lib/brand";
import { InPlaceForm } from "@/components/in-place-form";
import { createReservePost } from "@/app/reserve-actions";
import { pillarOptions } from "@/lib/pillar-options";

export const metadata: Metadata = { title: "Reserve shelf" };

type Row = {
  id: string;
  title: string;
  status: string;
  format: string;
  quality_score: number | null;
  proposed_date: string | null;
  video_asset_id: string | null;
  render_status: string | null;
  slide_asset_ids: string[] | null;
  slides_status: string | null;
  created_at: string;
};

// Every post on the reserve shelf (no date), by where it is: ready to fill
// an empty posting time, its video being made, waiting for approval, or
// still being written. Always shown, also when the shelf is empty.
export default async function ReservePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";
  const [{ data }, settings] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, title, status, format, quality_score, proposed_date, video_asset_id, render_status, slide_asset_ids, slides_status, created_at")
      .eq("brand_id", brand.id)
      .is("proposed_date", null)
      .in("status", ["approved", "ready_for_approval", "needs_revision", "in_review", "draft"])
      .order("created_at", { ascending: true })
      .limit(300),
    readKeeper(supabase, brand.id),
  ]);
  const rows = (data ?? []) as Row[];
  const approvedIds = rows.filter((r) => r.status === "approved").map((r) => r.id);
  const { data: jobRows } = approvedIds.length ? await supabase.from("publish_jobs").select("content_id, status").in("content_id", approvedIds) : { data: [] };
  const jobsOf = new Map<string, { status: string }[]>();
  for (const j of (jobRows ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  const withStage = rows.map((r) => ({ ...r, stage: postStage(r, r.status === "approved" ? (jobsOf.get(r.id) ?? []) : undefined) }));
  const group = (stages: Stage[]) => withStage.filter((r) => stages.includes(r.stage));
  const ready = group(["reserve"]);
  const building = group(["building"]);
  const waiting = group(["ready_for_approval", "needs_revision"]);
  const writing = group(["draft", "in_review"]);
  const page = slicePage(ready, params.rp);
  const { data: pillarRows } = await supabase.from("content_pillars").select("id, name, parent_id, status, sort_order").eq("brand_id", brand.id).order("sort_order");
  const pillars = (pillarRows ?? []) as { id: string; name: string; parent_id: string | null; status: string; sort_order: number }[];

  const line = (r: (typeof withStage)[number]) => (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={`/content/${r.id}?from=reserve`} className="min-w-0 font-medium hover:underline">{r.title}</Link>
      <span className="hint">
        {FORMAT_LABEL[r.format] ?? r.format}
        {r.quality_score !== null ? ` · ${r.quality_score}/100` : ""}
      </span>
      <span className={`badge ${STAGE_TONE[r.stage] ?? ""}`}>{STAGE_LABEL[r.stage]}</span>
    </div>
  );

  return (
    <div>
      <Link href="/content" className="hint">← Posts</Link>
      <h1 className="mb-2 mt-2 text-2xl font-bold">Reserve shelf</h1>
      <p className="hint mb-4 max-w-3xl">
        Approved posts with a finished video and no date. When a posting time is about to go empty (within {settings.fillHours} hours),
        one of these is scheduled there by itself and you get a notice. The app keeps {settings.shelfSize} on the shelf: when it is
        short, it takes timeless posts from the evergreen bank, you approve them as usual, and their video is made. To add any post
        yourself, press <span className="font-medium">Keep in reserve</span> on it (Needs me → Ready to schedule, or on the post&apos;s
        page). Change the shelf size in{" "}
        <Link href="/settings#keeper" className="text-accent hover:underline">Settings → Never an empty posting time</Link>.
      </p>

      <p className="hint mb-2">Counts below are for posts without a date only. Posts with a date are on the calendar, not on the shelf.</p>
      {canEdit(brand.role) && (
        <details className="card mb-6">
          <summary className="cursor-pointer font-semibold">Add a reserve post (no AI)</summary>
          <p className="hint mt-1">
            Your own words, or ChatGPT&apos;s pasted. The post has no date: once approved, its video is made and it joins the shelf by itself. Leave the
            script empty to get it from ChatGPT later (Posts → Write with ChatGPT); the app&apos;s AI never writes it.{" "}
            For the app&apos;s AI to write it, or to add reference links and pictures, use{" "}
            <Link href="/content/new?when=none" className="text-accent hover:underline">New post</Link> with “No date”.
          </p>
          <InPlaceForm action={createReservePost} className="mt-3 space-y-3" submitLabel="Add to the reserve" resetOnSuccess>
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem_14rem]">
              <div>
                <label className="label" htmlFor="rp_title">Title</label>
                <input className="input" id="rp_title" name="title" required minLength={4} maxLength={200} placeholder="e.g. Five things I wish I knew before moving to Singapore" />
              </div>
              <div>
                <label className="label" htmlFor="rp_format">Format</label>
                <select className="input" id="rp_format" name="format" defaultValue="short_video">
                  <option value="short_video">Short video</option>
                  <option value="carousel">Carousel</option>
                  <option value="long_video">Long YouTube video</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="rp_pillar">Pillar</label>
                <select className="input" id="rp_pillar" name="pillar_id" defaultValue="">
                  <option value="">From the words (automatic)</option>
                  {pillarOptions(pillars).map(({ pillar: p, sub }) => (
                    <option key={p.id} value={p.id}>{sub ? `— ${p.name}` : p.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="rp_hook">Hook (first line; optional, else the script&apos;s first sentence)</label>
              <input className="input" id="rp_hook" name="hook" maxLength={300} />
            </div>
            <div>
              <label className="label" htmlFor="rp_script">Script (optional; for a carousel, a line with only --- between slides)</label>
              <textarea className="input" id="rp_script" name="script" rows={8} maxLength={6000} placeholder="What the voice says, starting with the hook. 45 to 60 seconds for a short video (about 110 to 150 words)." />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="rp_caption">Caption (optional)</label>
                <textarea className="input" id="rp_caption" name="caption" rows={3} maxLength={2200} />
              </div>
              <div>
                <label className="label" htmlFor="rp_tags">Hashtags (optional, separated by spaces)</label>
                <input className="input" id="rp_tags" name="hashtags" maxLength={400} placeholder="nri singapore careers" />
              </div>
            </div>
            <p className="hint">The words are checked by the rules only (length, hook, call to action, words your brand avoids). Pictures come from the script&apos;s own words.</p>
          </InPlaceForm>
        </details>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        {[
          ["Ready", ready.length],
          ["Video being made", building.length],
          ["Waiting for your approval", waiting.length],
          ["Being written", writing.length],
        ].map(([label, n]) => (
          <div key={String(label)} className="card">
            <p className="hint">{label}</p>
            <p className="mt-1 text-2xl font-bold">{n}</p>
          </div>
        ))}
      </div>

      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">Ready ({ready.length} of {settings.shelfSize})</h2>
        {ready.length === 0 ? (
          <p className="card hint">
            Nothing ready yet. {building.length > 0 ? `${building.length} video${building.length === 1 ? " is" : "s are"} being made. ` : ""}
            {waiting.length > 0 ? `${waiting.length} post${waiting.length === 1 ? " waits" : "s wait"} for your approval below. ` : ""}
            Posts appear here once approved and their video is finished.
          </p>
        ) : (
          <ListNavScope name="Reserve shelf" items={ready.map((r) => ({ href: `/content/${r.id}`, title: r.title }))}>
            <ul className="space-y-2">
              {page.rows.map((r) => (
                <li key={r.id} className="card flex flex-wrap items-center gap-3">
                  {line(r)}
                  {isOwner && <PostRowActions id={r.id} from="reserve" schedule scheduleLabel="Schedule now" />}
                  <PostPreview id={r.id} label="Watch the video and read the script" />
                </li>
              ))}
            </ul>
            <Pager page={page.page} path="/content/reserve" params={params} param="rp" label="posts" />
          </ListNavScope>
        )}
      </section>

      {waiting.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold">Waiting for your approval ({waiting.length})</h2>
          <p className="hint mb-3">Approve the script; the video is then made and the post joins the shelf.</p>
          <ul className="space-y-2">
            {waiting.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center gap-3">
                {line(r)}
                {isOwner && (
                  <PostRowActions id={r.id} from="reserve" approve approveLabel={r.status === "needs_revision" ? "Approve as it is" : "Approve"} rewrite rewriteLabel={r.status === "needs_revision" ? "Let AI fix" : "Rewrite"} reject />
                )}
                <PostPreview id={r.id} label="Read the script">
                  {isOwner ? <PostNoteFields id={r.id} rewrite reject /> : null}
                </PostPreview>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(building.length > 0 || writing.length > 0) && (
        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold">On the way ({building.length + writing.length})</h2>
          <p className="hint mb-3">Nothing to do: these join the shelf by themselves.</p>
          <ul className="space-y-2">
            {[...building, ...writing].map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center gap-3">{line(r)}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
