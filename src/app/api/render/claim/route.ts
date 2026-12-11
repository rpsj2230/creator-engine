import { seriesLabel } from "@/lib/content/series";
import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { prepareGeneratedUpload } from "@/lib/storage";
import { FRAME_SIZES, type WatermarkPosition } from "@/lib/brand-kit/overlay";
import type { RenderJob } from "@/lib/media/render-job";
import { resolveMusic } from "@/lib/media/music";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { categoryFor } from "@/lib/content/templates";
import { pictureMode, picturesWaits } from "@/lib/media/pictures";
import { waitingVideos } from "@/lib/media/video-queue";
import { hasSlides } from "@/lib/media/slides-queue";
import { ensureCoverLine } from "@/lib/media/cover-line-server";
import { keyTerms } from "@/lib/media/cover-line";
import { blockedTerm, safeQuery, visualRulesText } from "@/lib/media/visual-rules";
import { ensureVisualPlan } from "@/lib/media/visual-plan-server";
import { placeMedia, type SceneVisual } from "@/lib/media/visual-plan";
import { boardStyleFor, parseVideoStyle, VIDEO_STYLE_ACTION } from "@/lib/media/video-style";
import { stockQueries } from "@/lib/media/stock";
import { CLONED_VOICE_TAG, coverShowsOwner, pickLook, showsPresenter, withCoverRecord, withPhotoChange, type PresenterChoice } from "@/lib/media/presenter-core";
import { coverReady, coverRecord, pickCover } from "@/lib/media/cover-style-core";
import { assetHasTag, postPresenterChoice, updatePresenter } from "@/lib/media/presenter";
import { failLipsync, LIPSYNC_GIVE_UP_HOURS, lipsyncFor, presenterForRender, startLipsync, type LipsyncRow } from "@/lib/media/presenter-lipsync";

// Long videos plan many scenes in one request, so the claim may take minutes.
export const maxDuration = 300;

type ScenePlanRow = { caption?: string; narration?: string; seconds?: number };

// The render worker calls this to claim the next post that has a voiceover but
// no assembled video. It atomically marks the post "rendering" and returns a
// self-contained job: the scene plan, brand colours and watermark, the audio
// asset id, and a direct upload destination for the finished MP4.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();

  // A post waiting for the free picture allowance is not offered until it has renewed.
  const [candidate] = await waitingVideos(admin, 1);
  if (!candidate) return NextResponse.json({ empty: true });

  // Claim it only if it is still "voiced", so two workers never take the same post.
  const { data: claimed } = await admin
    .from("content_items")
    .update({ render_status: "rendering", render_error: null })
    .eq("id", candidate.id)
    .eq("render_status", "voiced")
    .select("id")
    .maybeSingle();
  if (!claimed) return NextResponse.json({ empty: true });

  const fail = async (message: string) => {
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", candidate.id);
    return NextResponse.json({ error: message }, { status: 200 });
  };

  const scenePlan = (Array.isArray(candidate.scene_plan) ? candidate.scene_plan : []) as ScenePlanRow[];
  if (scenePlan.length === 0) return fail("No scene plan to render. Regenerate the voiceover first.");

  const { data: kit } = await admin.from("brand_kits").select("*").eq("brand_id", candidate.brand_id).maybeSingle();
  // The Brand Kit's strict visual rules apply to every visual below.
  const identity = parseIdentity(kit?.identity);

  // The owner as presenter: only when the voice really is the owner's cloned
  // voice (its file is marked) and the post qualifies. The video is made once
  // its lip-sync is, in parts by the presenter workflow; until then the post
  // goes back to waiting (and the queue passes over it). A lip-sync not yet
  // started (a voiceover recorded before) is started now.
  // The same test decides whether the cover may show the owner (below), so a
  // video voiced before the presenter keeps its usual cover when made again.
  let lipsync: LipsyncRow | null = null;
  let ownersVoice = false;
  let choice: PresenterChoice = null;
  try {
    choice = await postPresenterChoice(admin, candidate.id);
    const language = (candidate as { language?: string | null }).language ?? null;
    ownersVoice = Boolean(identity.presenter.enabled && candidate.voiceover_asset_id) && (await assetHasTag(admin, candidate.voiceover_asset_id as string, CLONED_VOICE_TAG));
    if (ownersVoice && showsPresenter(identity.presenter, { format: candidate.format, language, choice })) {
      lipsync = (await lipsyncFor(admin, candidate.id, candidate.voiceover_asset_id as string)) ?? (await startLipsync(admin, candidate, identity.presenter));
      if (lipsync?.status === "working") {
        if (Date.parse(lipsync.created_at) < Date.now() - LIPSYNC_GIVE_UP_HOURS * 3_600_000) {
          await failLipsync(admin, lipsync, `The lip-sync was not finished within ${LIPSYNC_GIVE_UP_HOURS} hours; the video is made without you.`);
          lipsync = null;
        } else {
          await admin.from("content_items").update({ render_status: "voiced" }).eq("id", candidate.id).eq("render_status", "rendering");
          return NextResponse.json({ error: "Waiting for the presenter's lip-sync." }, { status: 200 });
        }
      }
    }
  } catch (error) {
    console.error(`presenter for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
    lipsync = null;
  }

  // The owner's clips/images attached to this post become the scene visuals,
  // in order; scenes beyond the media list cycle back through it, and if there
  // is no media the scenes render as branded caption cards.
  type MediaJoin = { id: string; kind: string; title?: string | null; description?: string | null; tags?: string[] | null };
  type AssetJoin = { sort_order: number; media_assets: MediaJoin | MediaJoin[] | null };
  const { data: assetRows } = await admin
    .from("content_assets")
    .select("sort_order, media_assets!inner(id, kind, title, description, tags)")
    .eq("content_id", candidate.id)
    .in("media_assets.kind", ["image", "video"])
    // Reference pictures guide the writing only; they are never shown in the video.
    .or("role.is.null,role.neq.reference")
    .order("sort_order", { ascending: true });
  const media = ((assetRows ?? []) as AssetJoin[])
    .map((row) => {
      const m = Array.isArray(row.media_assets) ? row.media_assets[0] : row.media_assets;
      // A library file described with a blocked visual word is never used.
      if (m && blockedTerm(`${m.title ?? ""} ${m.description ?? ""} ${(m.tags ?? []).join(" ")}`, identity.blockedVisuals)) return null;
      return m && (m.kind === "image" || m.kind === "video") ? { id: m.id, kind: m.kind as "image" | "video" } : null;
    })
    .filter((m): m is { id: string; kind: "image" | "video" } => m !== null);

  // A carousel's video is its slides, one per scene, each shown whole while
  // it is read. That needs one drawn slide per spoken part; if the words were
  // changed since the slides were drawn, the usual pictures are used instead.
  const slideIds = Array.isArray(candidate.slide_asset_ids) ? candidate.slide_asset_ids.filter((id): id is string => typeof id === "string") : [];
  const slides = hasSlides(candidate.format) && candidate.slides_status === "ready" && slideIds.length === scenePlan.length ? slideIds : null;
  // The cover's words (a carousel's first slide is its own cover), written
  // while the scenes are planned: a short line naming what the video is about.
  const language = (candidate as { language?: string | null }).language ?? null;
  const coverWords = slides ? Promise.resolve("") : ensureCoverLine(admin, { id: candidate.id, brand_id: candidate.brand_id, title: candidate.title ?? null, hook: candidate.hook ?? null, script: candidate.script ?? null, language });

  // What each scene shows: an explainer board or stock footage, planned once
  // from the scene's words. The owner's own media go to footage scenes, each
  // used once (never repeated through the video).
  let visuals: (SceneVisual | null)[] = scenePlan.map(() => null);
  if (!slides) {
    let topic = "";
    if (candidate.pillar_id) {
      const { data: pillarRow } = await admin.from("content_pillars").select("name").eq("id", candidate.pillar_id).maybeSingle();
      topic = typeof pillarRow?.name === "string" ? pillarRow.name : "";
    }
    try {
      visuals = (await ensureVisualPlan(admin, { id: candidate.id, brand_id: candidate.brand_id, title: candidate.title ?? null, pillarName: topic, scene_plan: candidate.scene_plan, language, visualRules: visualRulesText(identity.visualRules, identity.blockedVisuals), blocked: identity.blockedVisuals })) ?? visuals;
    } catch (error) {
      console.error(`visual plan ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  // The topic's explainer style (Settings → Video style): whiteboard, dark
  // boards, or footage only (boards become footage of the scene's words).
  const { data: styleRows } = await admin.from("audit_logs").select("details").eq("brand_id", candidate.brand_id).eq("action", VIDEO_STYLE_ACTION).order("id", { ascending: false }).limit(1);
  const videoStyle = parseVideoStyle((styleRows?.[0] as { details?: unknown } | undefined)?.details ?? null);
  let parentPillar: string | null = null;
  if (candidate.pillar_id) {
    const { data: pr } = await admin.from("content_pillars").select("parent_id").eq("id", candidate.pillar_id).maybeSingle();
    parentPillar = (pr as { parent_id?: string | null } | null)?.parent_id ?? null;
  }
  const boardStyle = boardStyleFor(videoStyle, candidate.pillar_id ?? null, parentPillar);
  if (boardStyle === "footage") {
    visuals = visuals.map((v, i) => (v?.kind === "board" ? { kind: "footage" as const, query: safeQuery(stockQueries(typeof scenePlan[i]?.caption === "string" ? (scenePlan[i].caption as string) : "", i)[0] ?? "city street people", identity.blockedVisuals, i) } : v));
  }
  // A long video's chapter scenes are chapter cards: "Chapter 2" and its title.
  let chapterNo = 0;
  visuals = visuals.map((v, i) => {
    const title = typeof (scenePlan[i] as { chapter?: unknown } | undefined)?.chapter === "string" ? String((scenePlan[i] as { chapter?: unknown }).chapter) : "";
    if (!title) return v;
    chapterNo += 1;
    return { kind: "board" as const, board: { type: "term" as const, term: `Chapter ${chapterNo}`, meaning: title.slice(0, 60) } };
  });
  const mediaAt = placeMedia(visuals, media.length);

  // Background music. A choice made on the post wins; otherwise the Brand Kit
  // applies (an uploaded track first, then its built-in choice). "auto" reads
  // the post's own words and pillar to pick a suitable track.
  // The per-post column arrives with migration 0024; before that it reads as unset.
  const { data: own } = await admin.from("content_items").select("music_preset").eq("id", candidate.id).maybeSingle();
  const postPreset = typeof own?.music_preset === "string" ? own.music_preset : null;
  const kitPreset = typeof kit?.music_preset === "string" ? kit.music_preset : null;
  let pillarName = "";
  if ((postPreset === "auto" || (!postPreset && kitPreset === "auto")) && candidate.pillar_id) {
    const { data: pillar } = await admin.from("content_pillars").select("name").eq("id", candidate.pillar_id).maybeSingle();
    pillarName = typeof pillar?.name === "string" ? pillar.name : "";
  }
  const music = resolveMusic({
    postPreset,
    kitPreset,
    kitAssetId: (kit?.music_asset_id as string | null) ?? null,
    seed: candidate.id,
    category: pillarName ? categoryFor(pillarName) : "general",
    text: `${candidate.title ?? ""} ${candidate.hook ?? ""} ${candidate.script ?? ""}`,
  });

  let output;
  try {
    output = await prepareGeneratedUpload(admin, candidate.brand_id, `video-${candidate.id}.mp4`, "video/mp4");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not prepare the upload destination.");
  }
  // The cover people see before they press play: the title's strongest words
  // over the first picture (a carousel's first slide is its own cover). A
  // cover that cannot be prepared never stops the video.
  let cover: RenderJob["cover"] = null;
  try {
    // A series episode carries its series and number ("AI IN 60 SECONDS · #4").
    let label = seriesLabel(candidate.title ?? "") ?? pillarName;
    if (!label && candidate.pillar_id) {
      const { data: pillar } = await admin.from("content_pillars").select("name").eq("id", candidate.pillar_id).maybeSingle();
      label = typeof pillar?.name === "string" ? pillar.name : "";
    }
    cover = {
      line: await coverWords,
      keys: keyTerms(candidate.title ?? ""),
      label: label.length <= 40 ? label : "",
      output: await prepareGeneratedUpload(admin, candidate.brand_id, `cover-${candidate.id}.jpg`, "image/jpeg"),
    };
  } catch (error) {
    console.error(`cover upload for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }

  // A vertical video longer than an Instagram Story takes goes to the Story
  // in parts: the worker cuts them and uploads them here.
  let story: RenderJob["story"] = null;
  if (candidate.format !== "long_video") {
    try {
      const { STORY_MAX_PARTS } = await import("@/lib/media/story-cuts");
      const outputs = [];
      for (let n = 1; n <= STORY_MAX_PARTS; n++) outputs.push(await prepareGeneratedUpload(admin, candidate.brand_id, `story-${candidate.id}-${n}.mp4`, "video/mp4"));
      story = { outputs };
    } catch (error) {
      console.error(`story upload for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }

  // A long video also gets a vertical teaser for Instagram (the cover words
  // as its title, or the post's title).
  let teaser: RenderJob["teaser"] = null;
  if (candidate.format === "long_video") {
    try {
      teaser = { title: (cover?.line || candidate.title || "").slice(0, 90), output: await prepareGeneratedUpload(admin, candidate.brand_id, `teaser-${candidate.id}.mp4`, "video/mp4") };
    } catch (error) {
      console.error(`teaser upload for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }

  // The identical second copies in the other storage account (when there is
  // one), so the post can go out from whichever account has downloads left.
  let mirror: RenderJob["mirror"] = null;
  let teaserMirror: RenderJob["teaserMirror"] = null;
  try {
    const { prepareMirrorUpload } = await import("@/lib/storage");
    mirror = await prepareMirrorUpload(admin, candidate.brand_id, `video-${candidate.id}.mp4`, "video/mp4", output.storage_target_id);
    if (teaser) teaserMirror = await prepareMirrorUpload(admin, candidate.brand_id, `teaser-${candidate.id}.mp4`, "video/mp4", teaser.output.storage_target_id);
  } catch (error) {
    console.error(`second copy upload for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }

  // The light preview for watching in the app (saves the storage's downloads).
  let preview: RenderJob["preview"] = null;
  try {
    preview = await prepareGeneratedUpload(admin, candidate.brand_id, `preview-${candidate.id}.mp4`, "video/mp4");
  } catch (error) {
    console.error(`preview upload for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }

  // The stock clip library: approved clips to reuse, and clips to leave out.
  let clips: RenderJob["clips"] = null;
  try {
    const { clipsForRender } = await import("@/lib/media/clip-library");
    clips = await clipsForRender(admin, candidate.brand_id, candidate.id);
  } catch (error) {
    console.error(`clip library for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }

  // The finished lip-sync (above), laid into the video by the worker.
  let presenter: RenderJob["presenter"] = null;
  try {
    if (lipsync?.status === "ready") presenter = await presenterForRender(admin, lipsync, identity.presenter, kit?.accent_color ?? "#38bdf8");
  } catch (error) {
    console.error(`presenter for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }
  // Most covers show the owner (Settings → Presenter, 80% by default), in one
  // of the cover styles: the same style through a campaign, otherwise the one
  // used longest ago, with the outfit of this video when it shows them, or
  // one of the owner's photos (cover-style-core.ts). The choice is recorded,
  // so the same post made again keeps its cover. A look prepared before the
  // styles (a cut-out without its face) keeps the old cover.
  let coverPerson: RenderJob["coverPerson"] = null;
  try {
    const p = identity.presenter;
    const lookId = presenter?.lookId ?? null;
    const campaignId = candidate.campaign_id ?? null;
    if (cover && coverShowsOwner(p, candidate.id, coverReady(p, lookId), { ownersVoice, choice })) {
      const pick = pickCover(p, { contentId: candidate.id, campaignId, lookId });
      if (pick) {
        coverPerson = {
          style: pick.style.key,
          spec: pick.style.spec,
          stillAssetId: pick.source.still?.assetId ?? null,
          stillFace: pick.source.still?.face ?? null,
          cutoutAssetId: pick.source.cutout?.assetId ?? null,
          cutoutFace: pick.source.cutout?.face ?? null,
        };
        const now = new Date();
        const photoId = pick.source.id.startsWith("photo:") ? pick.source.id.slice("photo:".length) : null;
        await updatePresenter(admin, candidate.brand_id, (q) => {
          const next = withCoverRecord(q, coverRecord(pick, { contentId: candidate.id, campaignId }, now));
          return photoId ? withPhotoChange(next, photoId, { lastUsedAt: now.toISOString() }) : next;
        });
      }
    } else if (cover) {
      const legacy = presenter ? (p.looks.find((l) => l.id === presenter?.lookId) ?? null) : pickLook(p);
      if (legacy?.cutoutAssetId && !legacy.cutoutFace && coverShowsOwner(p, candidate.id, true, { ownersVoice, choice })) coverPerson = { cutoutAssetId: legacy.cutoutAssetId };
    }
  } catch (error) {
    console.error(`cover style for ${candidate.id}: ${error instanceof Error ? error.message : "failed"}`);
  }

  const job: RenderJob = {
    contentId: candidate.id,
    brandId: candidate.brand_id,
    // Long videos are landscape (a regular YouTube video); everything else vertical.
    frame: candidate.format === "long_video" ? FRAME_SIZES.wide : FRAME_SIZES.vertical,
    fps: 30,
    colors: {
      background: kit?.background_color ?? "#04050c",
      accent: kit?.accent_color ?? "#38bdf8",
      text: kit?.text_color ?? "#ffffff",
    },
    headingFont: kit?.heading_font ?? "Inter",
    audioAssetId: candidate.voiceover_asset_id as string,
    musicAssetId: music.assetId,
    musicTrack: music.track,
    imageStyle: identity.imageStyle || null,
    blockedVisuals: identity.blockedVisuals,
    watermark:
      kit?.watermark_enabled && kit?.watermark_asset_id
        ? {
            assetId: kit.watermark_asset_id as string,
            position: kit.watermark_position as WatermarkPosition,
            opacity: Number(kit.watermark_opacity),
            scale: Number(kit.watermark_scale),
            margin: Number(kit.watermark_margin),
          }
        : null,
    boardStyle,
    captionsOnBoards: videoStyle.captionsOnBoards,
    pictures: pictureMode(candidate.render_error),
    picturesWaited: picturesWaits(candidate.render_error),
    cover,
    story,
    teaser,
    clips,
    preview,
    mirror,
    teaserMirror,
    presenter,
    coverPerson,
    scenes: scenePlan.map((s, i) => {
      const slide = slides ? slides[i] : null;
      const at = slide ? null : mediaAt[i];
      const asset = at === null ? null : media[at];
      const visual = slide || asset ? null : visuals[i];
      return {
        caption: slide ? "" : typeof s.caption === "string" ? s.caption : "",
        narration: typeof s.narration === "string" ? s.narration : undefined,
        seconds: Number(s.seconds) > 0 ? Number(s.seconds) : 3,
        mediaAssetId: slide ?? asset?.id ?? null,
        mediaKind: slide ? ("image" as const) : (asset?.kind ?? null),
        ...(slide ? { fit: "contain" as const } : {}),
        ...(visual ? { visual } : {}),
      };
    }),
    output,
  };
  return NextResponse.json({ job });
}
