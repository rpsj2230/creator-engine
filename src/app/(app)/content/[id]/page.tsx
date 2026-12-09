import type { Metadata } from "next";
import { scriptStatsText } from "@/lib/content/script-stats";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { answerOwnerQuestions, writeWithoutDetails, approveContent, fixSelectedWithAI, saveAndApproveContent, buildWithoutPictures, cancelPublish, deleteContent, generateContent, generateVoiceoverAction, markPublished, recreateWithFeedback, rewriteWithChatGpt, rejectContent, renderSlidesAction, renderVideoAction, reopenContent, saveContent, schedulePublish, setPostMusic, fillFromLibraryAction } from "@/app/content-actions";
import { hasSlides } from "@/lib/media/slides-queue";
import { coverOf } from "@/lib/media/system-media";
import { MUSIC_AUTO, MUSIC_NONE, MUSIC_TRACKS, resolveMusic } from "@/lib/media/music";
import { categoryFor } from "@/lib/content/templates";
import { tableReady } from "@/lib/guard";
import { Flash, type FlashParams } from "@/components/flash";
import { setPostPresenter } from "@/app/presenter-actions";
import { parseChoice, parsePresenter, presenterNote, showsPresenter } from "@/lib/media/presenter-core";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL, PLATFORMS, STATUS_LABEL, WRITTEN_BY_LABEL } from "@/lib/content/labels";
import { postStage, STAGE_LABEL, STAGE_TONE } from "@/lib/content/stage";
import { PostRowActions, ReserveButton } from "@/components/post-row-actions";
import { DetailNav } from "@/components/detail-nav";
import { navList, navQuery } from "@/lib/nav-lists";
import { RUBRIC, type RubricKey } from "@/lib/content/quality";
import { createClient } from "@/lib/supabase/server";
import { isSocialPlatform, normalizePlatform, PLATFORM_LABEL, postLinks, publishedAt, publishingNow, publishSummary, type PublishJobView, type SocialPlatform } from "@/lib/social/core";
import { AutoRefresh } from "@/components/auto-refresh";
import { effectiveChannels } from "@/lib/content/default-channels";
import { readAutoSchedule, readDefaultChannels } from "@/lib/content/default-channels-server";
import { readCollaborators } from "@/lib/social/collaborators-server";
import { collaboratorsFor } from "@/lib/social/collaborators";
import { readOwnerQuestions } from "@/lib/content/owner-questions";
import { FOOTAGE_NOTE, isWorkerNote, workerNoteText } from "@/lib/media/voice-note";
import { isPictureInfo, isWaitingForPictures, missingPicturesLine, stockCredits } from "@/lib/media/pictures";
import { readCoverRecord } from "@/lib/media/cover-line-server";
import { coverLineKey, savedCoverLine } from "@/lib/media/cover-line";
import { coverLine } from "@/lib/media/cover";
import { InPlaceForm } from "@/components/in-place-form";
import { bringBackVideo } from "@/app/archive-actions";
import { courseEpisodeOf, learnPath, seriesOf } from "@/lib/content/series";
import { readCompanion } from "@/lib/content/course-companion";
import { companionKey } from "@/lib/content/course-companion-core";
import { setExtraSlides, setPostCampaign } from "@/app/new-post-actions";

export const metadata: Metadata = { title: "Content" };
// AI production runs several model calls in one request.
export const maxDuration = 300;

type Review = { id: number; attempt: number; reviewer: string; model: string | null; score: number | null; breakdown: Record<string, number>; issues: string[]; blocking: boolean };
type Version = { id: number; version: number; author: string; note: string | null; script: string; created_at: string };

const REVIEWER: Record<string, string> = { linter: "Automatic quality checks", critic: "Independent critic", fact_checker: "Fact checker", brand_editor: "Brand editor" };

export default async function ContentItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const { id } = await params;
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data: item } = await supabase.from("content_items").select("*, content_pillars(name)").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!item) notFound();
  // Everything else the page needs is read at the same time, not one after
  // another: each read is a round trip to the database.
  const publishJobsRead = async (): Promise<PublishJobView[]> => {
    if (!(await tableReady(supabase, "publish_jobs"))) return [];
    // The address and time of a published post arrive with migration 0029;
    // before it, the plainer list is read.
    const full = await supabase.from("publish_jobs").select("platform, status, error, scheduled_at, external_post_id, post_url, published_at, updated_at").eq("content_id", id);
    return ((full.error ? (await supabase.from("publish_jobs").select("platform, status, error, scheduled_at, external_post_id, updated_at").eq("content_id", id)).data : full.data) ?? []) as PublishJobView[];
  };
  const [reviewsR, versionsR, jobR, publishReady, publishJobs, defaultChannels, autoSchedule, ownerQuestions, coverR, kitR, usedR, footageR, collaboratorList, pillarRow, siblingsR, coverRecord] = await Promise.all([
    supabase.from("content_reviews").select("*").eq("content_id", id).order("attempt", { ascending: false }).order("id"),
    supabase.from("content_versions").select("id, version, author, note, script, created_at").eq("content_id", id).order("version", { ascending: false }).limit(20),
    supabase.from("generation_jobs").select("status, attempts, next_attempt_at, last_error").eq("content_id", id).maybeSingle(),
    tableReady(supabase, "publish_jobs"),
    publishJobsRead(),
    readDefaultChannels(supabase, brand.id),
    readAutoSchedule(supabase, brand.id),
    readOwnerQuestions(supabase, brand.id, id),
    item.video_asset_id
      ? supabase.from("media_assets").select("id").eq("brand_id", brand.id).contains("tags", [coverOf(id)]).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [] as { id: string }[] }),
    supabase.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    supabase.from("content_assets").select("role, media_assets(id, kind, title)").eq("content_id", id).order("sort_order"),
    supabase.from("content_assets").select("asset_id").eq("content_id", id).eq("role", "footage").limit(1),
    readCollaborators(supabase, brand.id),
    item.pillar_id ? supabase.from("content_pillars").select("parent_id").eq("id", item.pillar_id).maybeSingle() : Promise.resolve({ data: null }),
    // Previous / next when the page was not opened from a list: the posts
    // with the same status, by date.
    supabase.from("content_items").select("id, title").eq("brand_id", brand.id).eq("status", item.status).order("proposed_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).limit(400),
    item.format === "short_video" ? readCoverRecord(supabase, brand.id, id).catch(() => null) : Promise.resolve(null),
  ]);
  // The words on the video's cover: the owner's own, or the ones written for
  // this title (shown as the field's placeholder).
  const ownCover = coverRecord?.by === "owner" ? coverRecord.line : "";
  const autoCover = (coverRecord?.by === "ai" ? savedCoverLine(coverRecord, coverLineKey(item.title, item.hook)) : null) ?? coverLine(item.title ?? "", item.hook);
  const siblings = ((siblingsR.data ?? []) as { id: string; title: string }[]).map((r) => ({ href: `/content/${r.id}`, title: r.title }));
  // A course episode's build-along page (steps, code, questions), written
  // after its script: shown here so the owner can check it before approving.
  const course = courseEpisodeOf(item.title);
  const companion = course ? await readCompanion(supabase, id).catch(() => null) : null;
  const companionCurrent = Boolean(companion && companion.key === companionKey(item.script));
  // The list this page was opened from (Needs me → Ready to schedule, a month
  // of posts, a campaign…): previous / next stay in it.
  const fromKey = (flash as { from?: unknown }).from;
  const fromList = await navList(supabase, brand, typeof fromKey === "string" ? fromKey : null).catch(() => null);
  // A rejected post: still to review, or closed (off the calendar and lists).
  const closeMark = item.status === "rejected" ? await import("@/lib/content/closed").then((m) => m.readCloseMarks(supabase, [id])).then((m) => m.get(id)).catch(() => undefined) : undefined;
  // Who shares this post, from Settings → Collaborators.
  const postCollaborators = collaboratorsFor(collaboratorList, (item.pillar_id as string | null) ?? null, ((pillarRow.data as { parent_id?: string | null } | null)?.parent_id as string | null) ?? null);
  const job = jobR.data;
  const kitRow = kitR.data;
  const usedRows = usedR.data;
  const footageRows = footageR.data;
  const coverRows = coverR.data;
  const reviews = (reviewsR.data ?? []) as Review[];
  const versions = (versionsR.data ?? []) as Version[];
  const latestAttempt = reviews[0]?.attempt;
  const latest = reviews.filter((r) => r.attempt === latestAttempt);
  const critic = latest.find((r) => r.reviewer === "critic");
  const sources = (item.sources ?? []) as { title: string; url: string; date: string | null }[];
  const pillar = (Array.isArray(item.content_pillars) ? item.content_pillars[0] : item.content_pillars) as { name: string } | null;
  const editable = canEdit(brand.role) && item.status !== "published" && item.status !== "in_review";
  const isOwner = brand.role === "owner";
  // Something a channel can take: a finished video, one being made, or slide images.
  // A carousel or image post publishes its slide images only; any other post its video.
  const slideImages = Array.isArray(item.slide_asset_ids) && item.slide_asset_ids.length > 0;
  const hasOutput = ["carousel", "image"].includes(String(item.format)) ? slideImages : Boolean(item.video_asset_id) || ["voicing", "voiced", "rendering"].includes(String(item.render_status ?? "")) || slideImages;
  const approvable = ["draft", "ready_for_approval", "needs_revision"].includes(item.status) && !item.quality_blocked && (item.quality_score === null || item.quality_score >= 85);
  const publishedWhere = publishSummary(publishJobs);
  // A post with no channels of its own shows the brand's defaults ticked.
  const shownChannels = effectiveChannels((item.platforms ?? []) as string[], defaultChannels);
  // A channel is going out right now (or is due and about to): the page
  // updates itself until it has.
  const goingOut = publishingNow(publishJobs, new Date());
  // The cover drawn with the video (sent to each channel as its thumbnail).
  const coverId = (coverRows?.[0]?.id as string | undefined) ?? null;
  // The light preview (about 3 MB) is what plays here; the full file only on
  // request. Both count against the storage's free daily downloads, and are
  // paused when what is left is needed by today's scheduled posts.
  const { previewOf } = await import("@/lib/media/system-media");
  const { data: previewRows } = item.video_asset_id ? await supabase.from("media_assets").select("id").eq("brand_id", brand.id).contains("tags", [previewOf(id)]).order("created_at", { ascending: false }).limit(1) : { data: [] };
  const previewId = ((previewRows ?? [])[0] as { id?: string } | undefined)?.id ?? null;
  const playCheck = item.video_asset_id ? await (await import("@/lib/storage/read-budget")).checkRead(previewId ?? (item.video_asset_id as string), "preview") : { ok: true };
  // A published video moved to the TeraBox archive: it still plays (streamed
  // from TeraBox); posting it again needs it back in the main storage.
  let archivedVideo: { broken: boolean } | null = null;
  if (item.video_asset_id && item.status === "published") {
    const { data: videoRow } = await supabase.from("media_assets").select("tags").eq("id", item.video_asset_id).maybeSingle();
    if (((videoRow?.tags ?? []) as string[]).includes("archived")) {
      const { readArchiveHealth } = await import("@/lib/storage/archive");
      archivedVideo = { broken: (await readArchiveHealth(supabase, brand.id).catch(() => null))?.state === "broken" };
    }
  }
  // Channels a published post has not reached: cancelled, failed, or chosen
  // but never sent. "Publish to the rest now" sends it there.
  const sentOrGoing = new Set(publishJobs.filter((j) => j.status === "published" || j.status === "queued" || j.status === "publishing").map((j) => j.platform));
  const rest = [
    ...new Set([
      ...publishJobs.filter((j) => j.status === "canceled" || j.status === "failed").map((j) => j.platform),
      ...shownChannels.map((label) => normalizePlatform(label)).filter((p): p is SocialPlatform => p !== null),
    ]),
  ].filter((p) => !sentOrGoing.has(p));
  // Which music this video gets: the post's own choice, else the Brand Kit's.
  const musicPerPost = "music_preset" in item; // the column arrives with migration 0024
  const pillarLabel = (Array.isArray(item.content_pillars) ? item.content_pillars[0]?.name : item.content_pillars?.name) ?? "";
  const music = resolveMusic({
    postPreset: (item.music_preset as string | null | undefined) ?? null,
    kitPreset: typeof kitRow?.music_preset === "string" ? kitRow.music_preset : null,
    kitAssetId: (kitRow?.music_asset_id as string | null | undefined) ?? null,
    seed: item.id,
    category: pillarLabel ? categoryFor(pillarLabel) : "general",
    text: `${item.title ?? ""} ${item.hook ?? ""} ${item.script ?? ""}`,
  });
  const musicLabel = music.assetId ? "your uploaded track" : music.track ? (MUSIC_TRACKS.find((t) => t.key === music.track)?.title ?? music.track) : "no music";
  const slidesReady = "slides_status" in item; // the columns arrive with migration 0025
  // The owner as presenter: shown in this video or not, and why.
  const presenter = parsePresenter(((kitRow as { identity?: Record<string, unknown> } | null)?.identity ?? {}).presenter);
  const presenterPerPost = "presenter" in item; // the column arrives with migration 0039
  const presenterChoice = parseChoice((item as { presenter?: unknown }).presenter);
  const presenterPost = { format: item.format, language: item.language, choice: presenterChoice };
  const presenterShown = showsPresenter(presenter, presenterPost);
  const presenterWhyNot = presenterShown ? null : presenterNote(presenter, presenterPost);
  const slideIds = Array.isArray(item.slide_asset_ids) ? (item.slide_asset_ids as string[]) : [];
  // A video post's "Also make carousel slides": the choice, and the words drawn from the script.
  const { isVideoFormat, slidesFromScript } = await import("@/lib/media/extra-slides-core");
  const videoPost = isVideoFormat(item.format);
  const extraSlides = videoPost ? (await (await import("@/lib/media/extra-slides")).readExtraSlides(supabase, [id])).get(id) ?? { on: false, text: null } : null;
  const drawnSlides = videoPost && item.script ? slidesFromScript({ title: String(item.title ?? ""), hook: String(item.hook ?? ""), script: String(item.script ?? "") }) : "";
  // A post whose video is edited from the owner's own footage. Its video is
  // made by editing that footage, not from a separate voiceover.
  const fromFootage = (footageRows ?? []).length > 0;
  const footageWaiting = item.render_status === "voicing" && item.render_error === FOOTAGE_NOTE;
  // Who made the stock photographs in the finished video.
  const photoCredits = !fromFootage && Array.isArray(item.scene_plan) ? stockCredits(item.scene_plan as { credit?: unknown }[]) : [];
  // Scenes of the finished video that show no picture (only for videos built from a script).
  const missingPictures = !fromFootage && Array.isArray(item.scene_plan) ? missingPicturesLine((item.scene_plan as { picture?: unknown }[]).map((scene) => scene.picture)) : "";
  const narrated = fromFootage && Array.isArray(item.scene_plan) && (item.scene_plan as { clip?: unknown }[]).some((scene) => Number.isInteger(scene.clip));
  type Attached = { id: string; kind: string; title: string; role: string | null };
  const attached = (usedRows ?? [])
    .map((r) => {
      const m = (Array.isArray(r.media_assets) ? r.media_assets[0] : r.media_assets) as { id: string; kind: string; title: string } | null;
      return m ? { ...m, role: ((r as { role?: string | null }).role ?? null) as string | null } : null;
    })
    .filter((m): m is Attached => m !== null);
  // Reference pictures (New post) guide the writing only; the rest is used in the video.
  const usedMedia = attached.filter((m) => m.role !== "reference" && m.role !== "footage");
  const referenceMedia = attached.filter((m) => m.role === "reference");
  // The campaign choice on the page (a single post, or one of the running campaigns).
  const { data: campaignChoices } = canEdit(brand.role)
    ? await supabase.from("campaigns").select("id, name, ends_on").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(50)
    : { data: [] };
  const month = item.proposed_date ? `?month=${String(item.proposed_date).slice(0, 7)}` : "";

  return (
    <div>
      <Link href={`/content${month}`} className="hint">← Content</Link>
      <div className="mt-2">
        <DetailNav current={`/content/${id}`} items={fromList && fromList.items.some((i) => i.href === `/content/${id}`) ? fromList.items : siblings} name={fromList && fromList.items.some((i) => i.href === `/content/${id}`) ? fromList.name : `Posts: ${STATUS_LABEL[item.status] ?? "all"}`} query={fromList && fromList.items.some((i) => i.href === `/content/${id}`) ? navQuery(fromList.key) : ""} />
      </div>
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{item.title}</h1>
        {(() => {
          const stage = postStage(item, publishReady && (item.status === "approved" || item.status === "published") ? publishJobs : undefined);
          return <span className={`badge ${STAGE_TONE[stage] ?? ""}`}>{STAGE_LABEL[stage]}</span>;
        })()}
        {item.written_by && WRITTEN_BY_LABEL[item.written_by] && <span className="badge">{WRITTEN_BY_LABEL[item.written_by]}</span>}
        {archivedVideo && <span className={`badge ${archivedVideo.broken ? "border-danger text-danger" : ""}`}>In TeraBox archive</span>}
        {!item.campaign_id && <span className="badge">Single post</span>}
      </div>
      {canEdit(brand.role) && item.status !== "published" && (
        <InPlaceForm action={setPostCampaign.bind(null, id)} submitLabel="Save" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="post-campaign" className="hint">Campaign</label>
          <select id="post-campaign" name="campaign_id" defaultValue={item.campaign_id ?? ""} className="input h-9 w-auto py-1">
            <option value="">None: a single post</option>
            {((campaignChoices ?? []) as { id: string; name: string; ends_on: string | null }[])
              .filter((c) => c.id === item.campaign_id || !c.ends_on || c.ends_on >= new Date().toISOString().slice(0, 10))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </InPlaceForm>
      )}
      <Flash {...flash} />
      <p className="hint mb-4">
        {pillar?.name ?? "No pillar"} · {FORMAT_LABEL[item.format]}
        {item.approved_at ? ` · approved ${new Date(item.approved_at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })}` : ""}
      </p>
      {item.status === "approved" && (
        <p className="mb-4 rounded-lg border border-accent px-4 py-3 text-sm">
          This version is approved and locked. If you change the title, hook, script, caption or hashtags, the approval is withdrawn and it must be approved again. The date and platforms can change freely.
        </p>
      )}
      {(item.status === "approved" || item.status === "published") && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border px-4 py-3">
          <span className="text-sm font-semibold">Publishing kit</span>
          <a href={`/api/export/content/${id}`} className="btn-secondary min-h-9 px-3">
            <Download className="h-4 w-4" /> Download kit (.zip)
          </a>
          {isOwner && item.status === "approved" && (
            <form action={markPublished}>
              <input type="hidden" name="id" value={id} />
              <button className="btn-secondary min-h-9 px-3">Mark as published</button>
            </form>
          )}
          {item.status === "published" && <span className="badge border-ok text-ok">Published</span>}
          <span className="hint w-full">Video, caption and hashtags in one zip — post it on any platform, then mark it published.</span>

          {publishReady && (
            <div className="mt-2 w-full border-t border-border pt-2">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Channels</span>
                {!hasOutput && (
                  <span className="w-full rounded-lg border border-warn px-3 py-2 text-sm">
                    Nothing to publish yet:{" "}
                    {["carousel", "image"].includes(String(item.format))
                      ? "the slide images are not ready yet: create them under Slide images below."
                      : item.render_status === "failed"
                      ? `the video could not be made (${String(item.render_error ?? "no reason given").slice(0, 160)}). Press “Generate voiceover” below under Voice and video to try again.`
                      : ["voicing", "voiced", "rendering"].includes(String(item.render_status ?? ""))
                        ? "the voiceover and video are being made. This page shows them when ready."
                        : "make the voiceover and video below under Voice and video first."}
                  </span>
                )}
                {isOwner && item.status === "approved" && hasOutput && (
                  <form action={schedulePublish}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="when" value="now" />
                    <button className="btn min-h-9 px-3" disabled={goingOut}>{goingOut ? "Publishing…" : "Publish now"}</button>
                  </form>
                )}
                {isOwner && item.status === "approved" && hasOutput && (
                  <form action={schedulePublish}>
                    <input type="hidden" name="id" value={id} />
                    <button className="btn-secondary min-h-9 px-3">{publishJobs.length ? "Reschedule" : "Schedule to publish"}</button>
                  </form>
                )}
                {isOwner && item.status === "approved" && (item.proposed_date || publishJobs.some((j) => j.status === "queued")) && (
                  <ReserveButton id={id} scheduled={publishJobs.some((j) => j.status === "queued")} />
                )}
                {item.status === "approved" && !item.proposed_date && !publishJobs.some((j) => j.status === "queued") && (
                  <span className="badge">On the reserve shelf</span>
                )}
                {postCollaborators.length > 0 && (
                  <span className="hint w-full">
                    With{" "}
                    {postCollaborators
                      .map((c) => `${c.name} (${[c.instagram && `Instagram @${c.instagram}`, c.facebookPageId && "Facebook Page invite", c.youtube && `YouTube ${c.youtube}`, c.linkedin && "LinkedIn mention"].filter(Boolean).join(", ") || "no channel set"})`)
                      .join("; ")}
                    . <Link href="/settings#collaborators" className="font-medium text-accent">Change</Link>
                  </span>
                )}
                {isOwner && item.status === "published" && rest.length > 0 && (
                  <form action={schedulePublish}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="when" value="now" />
                    <button className="btn min-h-9 px-3" disabled={goingOut}>
                      {goingOut ? "Publishing…" : `Publish to the rest now: ${rest.map((p) => (isSocialPlatform(p) ? PLATFORM_LABEL[p] : p)).join(", ")}`}
                    </button>
                  </form>
                )}
                {isOwner && publishJobs.some((j) => j.status === "queued" || j.status === "failed") && (
                  <form action={cancelPublish}>
                    <input type="hidden" name="id" value={id} />
                    <button className="btn-secondary min-h-9 px-3 text-danger">Cancel</button>
                  </form>
                )}
                <Link href="/publish" className="text-sm font-medium text-accent">Manage connections</Link>
              </div>
              {publishJobs.length === 0 ? (
                <p className="hint">Auto-publishes to your connected accounts (YouTube, Facebook, Instagram, LinkedIn) on the scheduled date. Connect accounts in Channels and tick the post&apos;s platforms.</p>
              ) : (
                <>
                  <p className={`mb-2 text-sm font-medium ${publishedWhere.tone === "all" ? "text-ok" : ""}`}>{publishedWhere.text}</p>
                  {goingOut && <AutoRefresh seconds={8} />}
                  <ul className="space-y-1.5 text-sm">
                    {publishJobs.map((j) => {
                      const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: brand.timezone ?? "Asia/Kolkata" }) : "");
                      const links = j.status === "published" ? postLinks(j.platform, j.external_post_id, j.post_url) : [];
                      return (
                        <li key={j.platform} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5">
                          <span className="font-medium">{isSocialPlatform(j.platform) ? PLATFORM_LABEL[j.platform] : j.platform}</span>
                          <span className={j.status === "failed" ? "text-danger" : j.status === "published" ? "text-ok" : "hint"}>
                            {j.status === "queued" && `Scheduled for ${when(j.scheduled_at)}${j.error ? ` · ${j.error}` : ""}`}
                            {j.status === "publishing" && "Publishing now…"}
                            {j.status === "published" && `Published ✓ ${when(publishedAt(j))}`}
                            {j.status === "failed" && `Failed: ${j.error ?? "unknown reason"}`}
                            {j.status === "canceled" && "Canceled"}
                            {links.map((link) => (
                              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" className="ml-2 font-medium text-accent underline-offset-2 hover:underline">
                                {link.label} ↗
                              </a>
                            ))}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {publishJobs.some((j) => j.status === "failed") && isOwner && item.status === "approved" && (
                    <p className="hint mt-2">Press “Reschedule” to try the failed channel again; channels that already published the post are not sent it twice.</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {item.status === "rejected" ? (
        <section className="mb-4 rounded-lg border border-danger px-4 py-3 text-sm">
          <p>
            <span className="font-semibold">Rejected:</span> {item.rejection_reason?.trim() || <span className="hint">no reason given</span>}
          </p>
          <p className="hint mt-1">
            {closeMark?.closed
              ? `Closed ${new Date(closeMark.at).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" })}: it is not on the calendar or the lists, only under Posts → Rejected → Closed.`
              : "To review under Posts → Rejected. Close it when you are done with it: it then leaves the calendar and the lists (nothing is deleted)."}{" "}
            <Link href={closeMark?.closed ? "/content/rejected?tab=closed" : "/content/rejected"} className="text-accent hover:underline">Rejected posts →</Link>
          </p>
          {isOwner && (
            <div className="mt-2">
              <PostRowActions id={id} close={!closeMark?.closed} reviewAgain={Boolean(closeMark?.closed)} bringBack noOpen />
            </div>
          )}
        </section>
      ) : (
        item.rejection_reason &&
        !(ownerQuestions && !ownerQuestions.answered) && (
          <p className="mb-4 rounded-lg border border-danger px-4 py-3 text-sm"><span className="font-semibold">Rejected:</span> {item.rejection_reason}</p>
        )
      )}

      {ownerQuestions && !ownerQuestions.answered && isOwner && !["approved", "published"].includes(item.status) && (
        <section className="card mb-6 border-accent">
          <h2 className="font-semibold">Your details are needed ({ownerQuestions.questions.length} short question{ownerQuestions.questions.length === 1 ? "" : "s"})</h2>
          <p className="hint mt-1">
            This post is about your own experience, which the AI does not know and never invents, so it could not be finished. Answer in a
            sentence or two; skip any you prefer not to answer. Your answers are saved to your{" "}
            <Link href="/brain/knowledge" className="font-medium text-accent">Personal knowledge</Link> and used for future posts too, and this
            post is rewritten with them straight away.
          </p>
          {ownerQuestions.note && <p className="mt-2 rounded-lg border border-border px-3 py-2 text-sm"><span className="font-medium">Please leave out:</span> {ownerQuestions.note}.</p>}
          <form action={answerOwnerQuestions} className="mt-3 space-y-3">
            <input type="hidden" name="id" value={id} />
            {ownerQuestions.questions.map((question, index) => (
              <div key={index}>
                <label className="label" htmlFor={`answer_${index}`}>{question}</label>
                <input type="hidden" name={`answerq_${index}`} value={question} />
                <textarea className="input" id={`answer_${index}`} name={`answer_${index}`} rows={2} maxLength={2000} defaultValue={ownerQuestions.suggestions?.[index] ?? ""} />
                {ownerQuestions.suggestions?.[index] && <p className="hint mt-1">Suggested from your Personal knowledge and what is typical for you. Edit it if it is not true; clear it to skip.</p>}
              </div>
            ))}
            <button className="btn">Confirm my answers and rewrite the post</button>{" "}
            <button className="btn-secondary" formAction={writeWithoutDetails.bind(null, id)}>
              Write it without my details
            </button>
          </form>
        </section>
      )}

      {job && (
        <p className="mb-4 rounded-lg border border-border px-4 py-3 text-sm">
          <span className="font-semibold">AI status:</span>{" "}
          {job.status === "queued" && "Queued. It will be written in the background shortly."}
          {job.status === "running" && "Being written and reviewed now."}
          {job.status === "waiting" && `Waiting for free AI quota. Next try ${new Date(job.next_attempt_at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })}.`}
          {job.status === "done" && "Written and reviewed. Check it, then approve."}
          {job.status === "failed" && `Could not be written: ${job.last_error ?? "unknown reason"}`}
        </p>
      )}

      <form action={saveContent} className="card mb-6 space-y-4">
        <input type="hidden" name="id" value={id} />
        <fieldset disabled={!editable} className="space-y-4">
          <div>
            <label className="label" htmlFor="title">Title</label>
            <input className="input" id="title" name="title" defaultValue={item.title} required />
          </div>
          <div>
            <label className="label" htmlFor="hook">Opening hook</label>
            <textarea className="input" id="hook" name="hook" rows={2} defaultValue={item.hook ?? ""} />
          </div>
          {item.format === "short_video" && (
            <div>
              <label className="label" htmlFor="cover_line">Words on the cover (optional)</label>
              <input className="input" id="cover_line" name="cover_line" maxLength={42} defaultValue={ownCover} placeholder={autoCover} />
              <p className="hint mt-1">
                The big words on the thumbnail and the video&apos;s first seconds. Up to 6 words that name the topic, e.g. &ldquo;Singapore job offer? Ask these 4 first&rdquo;. Leave empty to use the line written for this title{autoCover ? <> (now: &ldquo;{autoCover}&rdquo;)</> : null}. Changing it rebuilds the video and its cover.
              </p>
            </div>
          )}
          <div>
            <label className="label" htmlFor="script">Script</label>
            {item.script && item.format !== "carousel" && item.format !== "image" && (
              <p className="hint mb-1">{[FORMAT_LABEL[String(item.format)] ?? "", scriptStatsText(item.script)].filter(Boolean).join(" · ")}</p>
            )}
            <textarea className="input" id="script" name="script" rows={item.format === "long_video" ? 30 : 12} defaultValue={item.script} />
          </div>
          <div>
            <label className="label" htmlFor="caption">Caption</label>
            <textarea className="input" id="caption" name="caption" rows={4} defaultValue={item.caption} />
          </div>
          <div>
            <label className="label" htmlFor="hashtags">Hashtags</label>
            <input className="input" id="hashtags" name="hashtags" defaultValue={(item.hashtags ?? []).map((h: string) => `#${h}`).join(" ")} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="format">Format</label>
              <select className="input" id="format" name="format" defaultValue={item.format}>
                {Object.entries(FORMAT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="language">Language</label>
              <select className="input" id="language" name="language" defaultValue={item.language}>
                {[...new Set(["English", "Hindi", "Hinglish", item.language])].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="proposed_date">Proposed date</label>
              <input className="input" id="proposed_date" name="proposed_date" type="date" defaultValue={item.proposed_date ?? ""} />
            </div>
          </div>
          <fieldset>
            <legend className="label">Platforms</legend>
            {(item.platforms ?? []).length === 0 && <p className="hint mb-1 text-xs">Ticked from your default channels (Settings → Channels for every post). Untick any this post should skip, then Save.</p>}
            <div className="flex flex-wrap gap-4">
              {PLATFORMS.map((platform) => (
                <label key={platform} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="platforms" value={platform} defaultChecked={shownChannels.includes(platform)} /> {platform}
                </label>
              ))}
            </div>
          </fieldset>
          {editable && (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-secondary">Save</button>
              {isOwner && ["draft", "ready_for_approval", "needs_revision", "rejected"].includes(item.status) && (
                <button className="btn" formAction={saveAndApproveContent}>
                  Save and approve
                </button>
              )}
            </div>
          )}
        </fieldset>
      </form>

      <section className="card mb-6">
        <h2 className="mb-2 font-semibold">Quality review</h2>
        {item.quality_score === null ? (
          <p className="hint">Not reviewed. {item.script ? "These words have not been through the AI quality review." : "Write a script or start AI production."}</p>
        ) : (
          <>
            <p className="mb-3 text-sm">
              <span className="text-2xl font-bold">{item.quality_score}</span> / 100 after {item.review_attempts} attempt{item.review_attempts === 1 ? "" : "s"}.{" "}
              {item.quality_score >= 90 ? "Excellent." : item.quality_score >= 85 ? "Eligible for approval." : item.quality_score >= 70 ? "Needs revision before it can be approved." : "Below the minimum."}
              {item.quality_blocked && <span className="font-semibold text-danger"> A blocking issue prevents approval.</span>}
            </p>
            {critic && (
              <ul className="mb-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {(Object.keys(RUBRIC) as RubricKey[]).map((key) => (
                  <li key={key} className="flex justify-between gap-2">
                    <span>{RUBRIC[key].label}</span>
                    <span className="font-semibold">{critic.breakdown[key] ?? 0} / {RUBRIC[key].max}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {latest.map((review) => (
          <div key={review.id} className="mt-3 border-t border-border pt-3 text-sm">
            <p className="font-semibold">
              {REVIEWER[review.reviewer] ?? review.reviewer}
              {review.blocking && <span className="badge ml-2 border-danger text-danger">Blocking</span>}
              {review.model && <span className="hint ml-2 font-normal">{review.model}</span>}
            </p>
            {review.issues.length === 0 ? <p className="hint">No issues raised.</p> : (
              <ul className="list-disc pl-5">{review.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
            )}
          </div>
        ))}
        {isOwner && !["approved", "published", "in_review"].includes(item.status) && (
          <form action={generateContent} className="mt-4 border-t border-border pt-4">
            <input type="hidden" name="id" value={id} />
            <button className="btn-secondary">{item.script ? "Rewrite and review with AI" : "Write and review with AI"}</button>
            <p className="hint mt-2">Writes a draft, runs automatic quality checks, has it reviewed by an independent critic, a fact checker and the brand editor, and revises up to three times. This can take a few minutes and replaces the current words.</p>
          </form>
        )}
        {isOwner && !item.script && !["approved", "published", "in_review"].includes(item.status) && (
          <form action={fillFromLibraryAction} className="mt-3">
            <input type="hidden" name="id" value={id} />
            <button className="btn-secondary">Use an evergreen post (no AI)</button>
            <p className="hint mt-2">Fills this slot with a finished post from the built-in library, without any AI. Your planned topic goes back to Ideas.</p>
          </form>
        )}
      </section>

      {usedMedia.length > 0 && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">Media used</h2>
          <ul className="list-disc pl-5 text-sm">
            {usedMedia.map((m) => (
              <li key={m.id}>
                {m.title} <span className="hint">({m.kind}{m.role === "own" ? ", chosen by you" : ""})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {course && (
        <section className="card mb-6">
          <h2 className="mb-1 font-semibold">Build-along page</h2>
          <p className="hint mb-2 text-sm">
            Episode {course.index + 1} of {course.series.fullName ?? course.series.name}: {course.lesson.practice.kind === "build" ? "steps, complete code and questions" : "steps and questions"}. It goes public at{" "}
            <span className="font-mono">{learnPath(course.series, seriesOf(item.title)?.episode)}</span> once the video is on YouTube, and the description links to it.
          </p>
          {course.lesson.terms.length > 0 && (
            <details className="mb-3 text-sm">
              <summary className="cursor-pointer font-medium">Key terms this episode explains ({course.lesson.terms.length})</summary>
              <dl className="mt-2 space-y-1.5">
                {course.lesson.terms.map((t) => (
                  <div key={t.term}>
                    <dt className="font-medium">{t.term}</dt>
                    <dd className="text-muted">{t.meaning}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {!companion ? (
            <p className="text-sm text-muted">Being written from the script (within about 20 minutes of the script being ready).</p>
          ) : (
            <div className="space-y-3 text-sm">
              {!companionCurrent && <p className="text-muted">The script has changed since this was written; a new version is on its way.</p>}
              <p>By the end the viewer can {course.lesson.outcome}.</p>
              <ol className="list-decimal space-y-1 pl-5">
                {companion.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {companion.code && (
                <details>
                  <summary className="cursor-pointer font-medium">The code ({companion.code.split("\n").length} lines{companion.needs.length ? `; installs ${companion.needs.join(", ")}` : ""})</summary>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-[#1e1e2e] p-3 text-xs leading-relaxed text-[#cdd6f4]">
                    <code>{companion.code}</code>
                  </pre>
                </details>
              )}
              <details>
                <summary className="cursor-pointer font-medium">Self-check questions ({companion.questions.length})</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  {companion.questions.map((q, i) => (
                    <li key={i}>
                      {q.q} <span className="text-muted">Answer: {q.a}</span>
                    </li>
                  ))}
                </ol>
              </details>
            </div>
          )}
        </section>
      )}
      {referenceMedia.length > 0 && (
        <section className="card mb-6">
          <h2 className="mb-1 font-semibold">References for the writer</h2>
          <p className="hint mb-2 text-sm">Given to the writer to guide the post; not shown in the video.</p>
          <ul className="flex flex-wrap gap-2">
            {referenceMedia.map((m) => (
              <li key={m.id} className="w-24">
                <a href={`/api/media/${m.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-border" title={m.title}>
                  {m.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/media/${m.id}`} alt={m.title} loading="lazy" className="aspect-square w-full object-cover" />
                  ) : (
                    <span className="flex aspect-square w-full items-center justify-center bg-surface-2 text-xs text-muted">{m.kind}</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasSlides(item.format) && item.script && item.script.trim().length > 0 && (
        <section className="card mb-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{item.format === "image" ? "Image" : "Slide images"}</h2>
            {slidesReady && item.slides_status !== "none" && (
              <span className={`badge ${item.slides_status === "failed" ? "border-danger text-danger" : item.slides_status === "ready" ? "border-accent text-accent" : "border-warn text-warn"}`}>
                {item.slides_status === "pending" && "Waiting to be drawn"}
                {item.slides_status === "rendering" && "Drawing…"}
                {item.slides_status === "ready" && (slideIds.length === 1 ? "Image ready" : `${slideIds.length} slides ready`)}
                {item.slides_status === "failed" && "Last attempt failed"}
              </span>
            )}
          </div>
          {!slidesReady ? (
            <p className="hint">
              To have this post&apos;s words drawn as branded images, run migration <code>0025_slide_images.sql</code> in Supabase.
            </p>
          ) : (
            <>
              {item.slides_status === "failed" && item.slides_error && (
                <p role="alert" className="mb-2 text-sm text-danger">{item.slides_error}</p>
              )}
              {slideIds.length > 0 ? (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {slideIds.map((assetId, index) => (
                    <li key={assetId}>
                      <a href={`/api/media/${assetId}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/media/${assetId}`} alt={`Slide ${index + 1} of ${slideIds.length}`} className="aspect-[4/5] w-full object-cover" loading="lazy" />
                      </a>
                      <p className="mt-1 text-center text-[11px] text-muted">
                        {index + 1} / {slideIds.length}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">
                  {item.slides_status === "pending" || item.slides_status === "rendering"
                    ? "Your words are being drawn as branded 4:5 images in your colours, with your logo. They appear here when ready."
                    : "No images yet."}
                </p>
              )}
              {isOwner && item.status !== "published" && (
                <form action={renderSlidesAction} className="mt-3 border-t border-border pt-3">
                  <input type="hidden" name="id" value={id} />
                  <button className="btn-secondary" disabled={item.slides_status === "pending" || item.slides_status === "rendering"}>
                    {item.slides_status === "pending" || item.slides_status === "rendering" ? "Queued…" : slideIds.length > 0 ? "Redraw the images" : "Create the images"}
                  </button>
                </form>
              )}
              <p className="hint mt-2">
                One image per slide, 1080 × 1350, ready for Instagram, Facebook and LinkedIn. They are redrawn automatically when
                you change the words, and are included in the kit download. Click an image to open it full size.
              </p>
            </>
          )}
        </section>
      )}

      {videoPost && extraSlides && item.script && item.script.trim().length > 0 && (canEdit(brand.role) || extraSlides.on) && (
        <section className="card mb-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Carousel slides as well</h2>
            {extraSlides.on && (
              <span className={`badge ${item.slides_status === "failed" ? "border-danger text-danger" : item.slides_status === "ready" ? "border-accent text-accent" : ""}`}>
                {item.slides_status === "ready" ? `${slideIds.length} slides ready` : item.slides_status === "pending" || item.slides_status === "rendering" ? "Being drawn…" : item.slides_status === "failed" ? "Last attempt failed" : "Drawn after approval"}
              </span>
            )}
          </div>
          <p className="hint mb-3 text-sm">
            Besides the video, slide images drawn from the script&apos;s main points (no AI), posted as a carousel on Instagram and Facebook next to the
            video. YouTube gets the video only.
          </p>
          {extraSlides.on && item.slides_status === "failed" && item.slides_error && <p role="alert" className="mb-2 text-sm text-danger">{item.slides_error}</p>}
          {extraSlides.on && slideIds.length > 0 && (
            <ul className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {slideIds.map((assetId, index) => (
                <li key={assetId}>
                  <a href={`/api/media/${assetId}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${assetId}`} alt={`Slide ${index + 1} of ${slideIds.length}`} className="aspect-[4/5] w-full object-cover" loading="lazy" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {canEdit(brand.role) && item.status !== "published" && (
            <InPlaceForm action={setExtraSlides.bind(null, id)} submitLabel="Save" className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="on" defaultChecked={extraSlides.on} /> Also make carousel slides
              </label>
              <label className="block text-sm">
                The slides&apos; words <span className="hint">(one slide per block, with a line of --- between slides; the first is the cover, the last closes)</span>
                <textarea name="text" rows={10} defaultValue={extraSlides.text ?? drawnSlides} className="input mt-1 font-mono text-xs" />
              </label>
              <p className="hint text-xs">
                {extraSlides.text ? "You changed these words; they stay as you wrote them." : "Drawn from the script; they follow it when the script is rewritten, unless you change them here."}
              </p>
            </InPlaceForm>
          )}
        </section>
      )}

      {item.script && item.script.trim().length > 0 && ["carousel", "image"].includes(String(item.format)) && (
        <p className="mb-6 rounded-lg border border-border px-3 py-2 text-sm">
          {item.format === "carousel"
            ? "This is a carousel: Instagram, Facebook and LinkedIn get its slide images as one post (up to 8 slides). No video is made from the slides, so YouTube, which takes videos only, is left out."
            : "This is an image post: Instagram, Facebook and LinkedIn get the image. No video is made from it, so YouTube is left out."}
        </p>
      )}

      {item.script && item.script.trim().length > 0 && !["carousel", "image"].includes(String(item.format)) && (
        <section className="card mb-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Voice and video</h2>
            {item.render_status && item.render_status !== "none" && (
              <span className="badge">
                {item.render_status === "voicing" && "Making voiceover…"}
                {item.render_status === "voiced" && (isWaitingForPictures(item.render_error) ? "Waiting for pictures" : "Voiceover ready")}
                {item.render_status === "rendering" && "Rendering video…"}
                {item.render_status === "ready" && "Video ready"}
                {item.render_status === "failed" && "Last attempt failed"}
              </span>
            )}
          </div>
          {isOwner && item.status !== "published" && isWaitingForPictures(item.render_error) && (
            <form action={buildWithoutPictures} className="mb-3 rounded-lg border border-warn px-3 py-2">
              <input type="hidden" name="id" value={id} />
              <p className="text-sm">{item.render_error}</p>
              <p className="hint mt-1">
                Nothing is needed from you: the video is built with pictures after the allowance renews. Your own photos and clips are
                never affected by this limit, so attaching some to a post (Media library) also avoids the wait.
              </p>
              <button className="btn-secondary mt-2">Build it now without pictures</button>
            </form>
          )}
          {item.render_error &&
            !isWaitingForPictures(item.render_error) &&
            (isWorkerNote(item.render_error) || isPictureInfo(item.render_error) ? (
              <p className="hint mb-3">{isWorkerNote(item.render_error) ? workerNoteText(item.render_error) : item.render_error}</p>
            ) : (
              <p className="mb-3 rounded-lg border border-danger px-3 py-2 text-sm text-danger">{item.render_error}</p>
            ))}

          {!item.video_asset_id && item.status === "published" && item.render_status === "ready" && (
            <p className="hint mb-3">
              This post&apos;s video file was removed from storage to save space (Storage → Free up space). It is still on the channels it went out on,
              and its words and cover stay here.
            </p>
          )}
          {archivedVideo && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className={archivedVideo.broken ? "text-danger" : "hint"}>
                {archivedVideo.broken
                  ? "This video is kept in your TeraBox archive, which has stopped (see Needs me), so it may not play until that is fixed."
                  : "This video is kept in your TeraBox archive and plays from there (a moment slower to start)."}
              </span>
              {isOwner && (
                <InPlaceForm action={bringBackVideo} submitLabel="Bring back to main storage">
                  <input type="hidden" name="assetId" value={item.video_asset_id ?? ""} />
                  <input type="hidden" name="postId" value={id} />
                </InPlaceForm>
              )}
            </div>
          )}
          {/* The current video is always shown, also while a newer version is being made. */}
          {item.video_asset_id && (
            <div className="mb-3">
              {playCheck.ok ? (
                <video
                  controls
                  preload="none"
                  playsInline
                  className="mx-auto max-h-[70vh] w-auto rounded-lg border border-border bg-black"
                  src={`/api/media/${previewId ?? item.video_asset_id}`}
                  poster={coverId ? `/api/media/${coverId}` : undefined}
                />
              ) : (
                <div className="rounded-lg border border-border p-3 text-sm">
                  {coverId && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/media/${coverId}`} alt="The video's cover" className="mx-auto mb-2 max-h-[50vh] w-auto rounded-md" />
                  )}
                  <p className="hint">Playing is paused to keep today&apos;s free storage downloads for your scheduled posts ({playCheck.reason}). It works again at 5:30 am India time; the post still goes out as planned.</p>
                </div>
              )}
              {playCheck.ok && previewId && (
                <p className="hint mt-1 text-center text-xs">
                  A light copy plays here to spare your storage&apos;s free downloads.{" "}
                  <a href={`/api/media/${item.video_asset_id}`} target="_blank" rel="noreferrer" className="text-accent hover:underline">Full quality ↗</a>
                </p>
              )}
              {coverId && (
                <div className="mt-3 flex flex-wrap items-start gap-3 rounded-lg border border-border p-3">
                  <a href={`/api/media/${coverId}`} target="_blank" rel="noreferrer" className="block w-24 shrink-0 overflow-hidden rounded-md border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${coverId}`} alt="The video's cover" className="aspect-[9/16] w-full object-cover" loading="lazy" />
                  </a>
                  <p className="hint min-w-48 flex-1">
                    <span className="font-medium text-text">The cover.</span> The title&apos;s strongest words over the first picture, kept inside
                    the middle square that every app shows. It is sent as the thumbnail to YouTube, Instagram (the Reel&apos;s cover), Facebook
                    and LinkedIn, and the same words open the video for its first two seconds. To change the words, change the title and
                    build the video again.
                  </p>
                </div>
              )}
              <p className="hint mt-1">
                {isWaitingForPictures(item.render_error)
                  ? "This is the earlier version of the video. The new one, with pictures, replaces it once it is built."
                  : ["voicing", "voiced", "rendering"].includes(String(item.render_status ?? ""))
                    ? "This is the current video. A newer version is being made and replaces it by itself when it is ready (usually within 30 minutes)."
                    : "Final 9:16 video with captions, watermark and voiceover. Approve the post to use it."}
              </p>
              {photoCredits.length > 0 && (
                <p className="hint mt-2">
                  Some scenes use free stock photos and clips: {photoCredits.slice(0, 8).join("; ")}
                  {photoCredits.length > 8 ? "; and others" : ""}. They are free to use; crediting them is a courtesy, except Coverr clips, whose credit the app adds to the caption itself.
                </p>
              )}
              {missingPictures && (
                <p className="mt-2 rounded-lg border border-warn px-3 py-2 text-sm">
                  {missingPictures} This happens when the free daily allowance for AI pictures was used up, or the picture service did not
                  answer, while the video was being built. Press “Re-render video” below to build it again: if the allowance is still used
                  up, the video waits and is built by itself after it renews (midnight UTC, 5:30 am in India).
                </p>
              )}
            </div>
          )}

          {item.voiceover_asset_id ? (
            <div className="mb-3">
              <audio controls preload="none" className="w-full" src={`/api/media/${item.voiceover_asset_id}`} />
              {item.voice_seconds && <p className="hint mt-1">About {Math.round(Number(item.voice_seconds))} seconds.</p>}
            </div>
          ) : (
            <p className="hint mb-3">No voiceover yet. Generate it from the script, then listen and approve.</p>
          )}

          {Array.isArray(item.scene_plan) && item.scene_plan.length > 0 && (
            <details className="mb-3">
              <summary className="cursor-pointer text-sm font-medium">Scene plan ({item.scene_plan.length} scenes)</summary>
              <ol className="mt-2 space-y-1 text-sm">
                {(item.scene_plan as { caption: string; seconds: number }[]).map((scene, i) => (
                  <li key={i} className="flex justify-between gap-2 border-b border-border py-1">
                    <span className="whitespace-pre-line">{scene.caption}</span>
                    <span className="hint shrink-0">{scene.seconds}s</span>
                  </li>
                ))}
              </ol>
            </details>
          )}

          {isOwner && item.status !== "published" && fromFootage && !item.voiceover_asset_id && (
            <div className="border-t border-border pt-3">
              <form action={renderVideoAction}>
                <input type="hidden" name="id" value={id} />
                <button className="btn-secondary" disabled={item.render_status === "rendering" || footageWaiting}>
                  {item.render_status === "rendering" || footageWaiting ? "Editing the footage…" : "Edit the footage again"}
                </button>
              </form>
              <p className="hint mt-2">
                {narrated
                  ? "This video is your footage with a voiceover written for it. To change the words, edit the script above (keep one paragraph for each clip), save, and press this button: your words are then read over the same clips. Press it without changing the script to have a new voiceover written."
                  : "This video was edited from your own footage. Press this to edit it again from the start, for example after changing the voice or the music."}
              </p>
            </div>
          )}
          {isOwner && item.status !== "published" && !(fromFootage && !item.voiceover_asset_id) && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              <form action={generateVoiceoverAction}>
                <input type="hidden" name="id" value={id} />
                <button className="btn-secondary">{item.voiceover_asset_id ? "Regenerate voiceover" : "Generate voiceover"}</button>
              </form>
              {item.voiceover_asset_id && (
                <form action={renderVideoAction}>
                  <input type="hidden" name="id" value={id} />
                  <button className="btn-secondary" disabled={item.render_status === "rendering"}>
                    {item.render_status === "rendering"
                      ? "Rendering…"
                      : item.video_asset_id
                        ? "Re-render video"
                        : "Create video"}
                  </button>
                </form>
              )}
            </div>
          )}
          {item.format === "short_video" && (
            <div className="mt-3 border-t border-border pt-3">
              <p className="text-sm">
                <span className="font-medium">Background music for this video:</span> {musicLabel}
                {!item.music_preset && <span className="text-muted"> (from your Brand Kit)</span>}
              </p>
              {isOwner && musicPerPost && item.status !== "published" && (
                <form action={setPostMusic} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={id} />
                  <div>
                    <label className="label" htmlFor="post_music">Change for this post only</label>
                    <select id="post_music" name="music_preset" className="input" defaultValue={(item.music_preset as string | null) ?? ""}>
                      <option value="">Follow the Brand Kit</option>
                      <option value={MUSIC_NONE}>None (voice only)</option>
                      <option value={MUSIC_AUTO}>A suitable track, chosen from this post&apos;s words</option>
                      {MUSIC_TRACKS.map((t) => (
                        <option key={t.key} value={t.key}>{t.title}</option>
                      ))}
                    </select>
                  </div>
                  <button className="btn-secondary">Save music</button>
                </form>
              )}
              <p className="hint mt-1">Music is added when the video is created, so re-render after changing it.</p>
            </div>
          )}
          {item.format === "short_video" && presenter.enabled && (
            <div className="mt-3 border-t border-border pt-3" id="presenter">
              <p className="text-sm">
                <span className="font-medium">You as presenter:</span>{" "}
                {presenterShown ? "yes, in your cloned voice, in one of your looks" : `no${presenterWhyNot ? ` (${presenterWhyNot})` : ""}`}
                {presenterChoice === null && <span className="text-muted"> (from Settings)</span>}
              </p>
              {isOwner && presenterPerPost && item.status !== "published" && (
                <form action={setPostPresenter} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="content_id" value={id} />
                  <div>
                    <label className="label" htmlFor="post_presenter">Change for this post only</label>
                    <select id="post_presenter" name="presenter" className="input" defaultValue={presenterChoice ?? ""}>
                      <option value="">Follow Settings</option>
                      <option value="on">Show me in this video</option>
                      <option value="off">Do not show me in this video</option>
                    </select>
                  </div>
                  <button className="btn-secondary">Save</button>
                </form>
              )}
              <p className="hint mt-1">Your voice and face are added when the voiceover is recorded, so press Regenerate voiceover after changing it.</p>
            </div>
          )}
          <p className="hint mt-3">
            To change the words, edit the script above and save, then regenerate the voiceover. Create the video to assemble
            captions, your watermark and the voiceover into a 9:16 MP4 — it renders in the background and you are notified when
            it is ready.
          </p>
        </section>
      )}

      {isOwner && item.status !== "published" && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">Not happy with it?</h2>
          <p className="hint mb-3">
            Say what you want changed, then choose who rewrites it. <span className="font-medium text-text">Recreate with this feedback</span>: the
            app&apos;s AI rewrites the whole post and re-voices it. <span className="font-medium text-text">Rewrite with ChatGPT (no AI)</span>: opens one
            prompt with the current script and your comment; copy it into ChatGPT and paste the reply back, and the post comes back for your approval.
            For a small wording fix, edit the script above instead.
          </p>
          <form action={recreateWithFeedback} className="space-y-2">
            <input type="hidden" name="id" value={id} />
            <textarea className="input" name="note" rows={3} maxLength={2000} placeholder="e.g. Make the hook punchier, add a real Singapore rent figure, and end with a clearer call to action." required />
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary">Recreate with this feedback</button>
              <button className="btn-secondary" formAction={rewriteWithChatGpt} title="No AI from the app: a ready prompt for ChatGPT with the current script and your comment">
                Rewrite with ChatGPT (no AI)
              </button>
            </div>
          </form>
        </section>
      )}

      {sources.length > 0 && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">Sources</h2>
          <ul className="list-disc pl-5 text-sm">
            {sources.map((source) => (
              <li key={source.url}>
                <a className="font-semibold text-accent" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                {source.date ? ` · ${source.date}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isOwner && (
        <section className="card mb-6 space-y-4">
          <h2 className="font-semibold">Decision</h2>
          {approvable && (
            <form action={approveContent}>
              <input type="hidden" name="ids" value={id} />
              <input type="hidden" name="back" value={`/content/${id}`} />
              <button className="btn">{autoSchedule ? "Approve and schedule" : "Approve"}</button>
              <p className="hint mt-2">
                Save any edits first.
                {autoSchedule
                  ? " Approving locks the words and schedules the post on your channels at its posting time (Settings → Channels for every post)."
                  : " Approving locks the words; nothing is published yet. Then watch the finished video and slides and press Schedule to publish (here, or under Needs me → Ready to schedule)."}
              </p>
            </form>
          )}
          {!approvable && !["approved", "published", "rejected", "in_review"].includes(item.status) && (
            <div className="space-y-2">
              <p className="hint">
                {item.quality_score !== null ? `Scored ${item.quality_score}/100, below the 85 needed` : "Not passed by the review yet"}
                {item.quality_blocked ? ", with a problem the review says must be fixed" : ""}. Three ways forward: correct the words above and press
                Save and approve; let the AI fix the review points for you; or approve it as it is if you are happy with it.
              </p>
              <div className="flex flex-wrap gap-2">
                <form action={fixSelectedWithAI}>
                  <input type="hidden" name="ids" value={id} />
                  <button className="btn-secondary">Let AI fix these points</button>
                </form>
                {!item.quality_blocked && (
                  <form action={approveContent}>
                    <input type="hidden" name="ids" value={id} />
                    <input type="hidden" name="back" value={`/content/${id}`} />
                    <button className="btn-secondary">Approve as it is</button>
                  </form>
                )}
              </div>
            </div>
          )}
          {item.status === "approved" && (
            <form action={reopenContent}>
              <input type="hidden" name="id" value={id} />
              <button className="btn-secondary">Withdraw approval</button>
            </form>
          )}
          {!["rejected", "published"].includes(item.status) && (
            <form action={rejectContent} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={id} />
              <div className="min-w-56 flex-1">
                <label className="label" htmlFor="reason">Reason for rejecting</label>
                <input className="input" id="reason" name="reason" maxLength={300} />
              </div>
              <button className="btn-secondary text-danger">Reject</button>
            </form>
          )}
        </section>
      )}

      {versions.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">Version history</h2>
          <ul className="space-y-2">
            {versions.map((version) => (
              <li key={version.id} className="card">
                <details>
                  <summary className="cursor-pointer text-sm">
                    <span className="font-semibold">Version {version.version}</span> · {version.author === "agent" ? "AI" : "You"} · {version.note ?? ""} ·{" "}
                    {new Date(version.created_at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })}
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap text-sm">{version.script || "(no script)"}</p>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canEdit(brand.role) && item.status !== "published" && (
        <form action={deleteContent}>
          <input type="hidden" name="id" value={id} />
          <button className="text-sm font-medium text-danger">Delete this piece</button>
        </form>
      )}
    </div>
  );
}
