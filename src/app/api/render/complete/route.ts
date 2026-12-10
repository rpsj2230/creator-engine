import { NextResponse, type NextRequest } from "next/server";
import { WORKER_CAPABILITIES_ACTION } from "@/lib/owner-todos-core";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { isScenePicture, isStorageCapError, missingPicturesLine, picturesNote, STORAGE_CAP_NOTE, waitNote } from "@/lib/media/pictures";
import { COVER_TAG, coverOf, VIDEO_TAG } from "@/lib/media/system-media";
import { registerGeneratedAsset, removeStored } from "@/lib/storage";
import { lookTag } from "@/lib/media/presenter-core";

export const maxDuration = 60;

type CompleteBody = {
  contentId?: string;
  ok?: boolean;
  storage_path?: string;
  storage_target_id?: string | null;
  external_id?: string | null;
  size?: number;
  error?: string;
  // The free allowance for AI pictures is used up and the video was not built:
  // it waits for the allowance to renew. `waited` is how often it has before.
  waitForPictures?: boolean;
  // The photo libraries asked to slow down: tried again within the hour.
  stockBusy?: boolean;
  waited?: number;
  // What each scene of the finished video shows: the owner's own media, an AI
  // picture, or nothing (the brand's plain background).
  scenePictures?: unknown[];
  // Who made each stock photograph ("" for scenes without one).
  sceneCredits?: unknown[];
  // The stock clip each scene used (null for none), for the clip library.
  sceneClips?: unknown[];
  picturesProblem?: string;
  // What the worker can use (a stock-video key, AI pictures, today's allowance).
  capabilities?: { stockVideoKey?: boolean; aiPictures?: boolean; aiPicturesUsedUp?: boolean };
  cover?: { storage_path?: string; storage_target_id?: string | null; size?: number } | null;
  // The Instagram Story parts of a video longer than a Story takes, in order.
  story?: { storage_path?: string; storage_target_id?: string | null; size?: number; seconds?: number }[] | null;
  // A long video's vertical teaser for Instagram.
  teaser?: { storage_path?: string; storage_target_id?: string | null; size?: number; seconds?: number; fingerprint?: { size?: number; md5?: string; sha256?: string; etag?: string } | null; mirror?: { storage_path?: string; storage_target_id?: string | null; size?: number; etag?: string } | null } | null;
  // The light preview for watching the video in the app.
  preview?: { storage_path?: string; storage_target_id?: string | null; size?: number } | null;
  // The finished file's size and fingerprints, and its identical second copy
  // in another storage account (mirror-core.ts).
  fingerprint?: { size?: number; md5?: string; sha256?: string; etag?: string } | null;
  mirror?: { storage_path?: string; storage_target_id?: string | null; size?: number; etag?: string } | null;
  // The owner as presenter: the look the video used, or why it was made
  // without the presenter (the lip-sync could not be made).
  presenter?: { lookId?: string | null; lipsyncId?: string | null; problem?: string | null } | null;
};

// The worker reports the outcome of a render here. On success it registers the
// uploaded MP4 as a media asset and marks the post's video ready for review; on
// failure it records the error so the owner can retry.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: CompleteBody;
  try {
    body = (await request.json()) as CompleteBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.contentId) return NextResponse.json({ error: "Missing contentId" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("id, brand_id, title, scene_plan, render_error, pillar_id").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });

  if (!body.ok && body.waitForPictures) {
    // Not a failure: the post goes back in the queue and is tried again once
    // the allowance has renewed. The owner is told once, with the way to have
    // the video at once.
    const waited = Math.max(0, Math.floor(Number(body.waited) || 0));
    const note = waitNote({ previous: item.render_error, busy: Boolean(body.stockBusy), waited });
    await admin.from("content_items").update({ render_status: "voiced", render_error: note }).eq("id", body.contentId);
    // The owner is told once: the first time a video waits for the next day.
    if (note === picturesNote(1)) {
      await admin.from("notifications").insert({
        brand_id: item.brand_id,
        type: "video",
        title: "A video is waiting for pictures",
        body: `“${String(item.title).slice(0, 120)}”: today's free allowance for AI pictures is used up, so the video was not built with plain backgrounds. It is built by itself once the allowance renews (midnight UTC, 5:30 am in India). To have it now without pictures, open the post and press “Build it now without pictures”.`,
        link: `/content/${body.contentId}`,
      });
    }
    return NextResponse.json({ ok: true, waiting: true, note });
  }

  // The file storage's daily download cap: not a failure, the video waits
  // for the cap to renew and is built by itself then.
  if (!body.ok && isStorageCapError(body.error)) {
    await admin.from("content_items").update({ render_status: "voiced", render_error: STORAGE_CAP_NOTE }).eq("id", body.contentId);
    return NextResponse.json({ ok: true, waiting: true, note: STORAGE_CAP_NOTE });
  }

  if (!body.ok) {
    await admin
      .from("content_items")
      .update({ render_status: "failed", render_error: (body.error ?? "Render failed").slice(0, 500) })
      .eq("id", body.contentId);
    return NextResponse.json({ ok: true });
  }

  if (!body.storage_path) return NextResponse.json({ error: "Missing storage_path" }, { status: 400 });

  let assetId: string;
  try {
    assetId = await registerGeneratedAsset(admin, item.brand_id, {
      storage_path: body.storage_path,
      storage_target_id: body.storage_target_id ?? null,
      external_id: body.external_id ?? null,
      name: `video-${body.contentId}.mp4`,
      mime: "video/mp4",
      size: Number(body.size) > 0 ? Number(body.size) : 0,
      uploadedBy: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the video.";
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", body.contentId);
    return NextResponse.json({ error: message }, { status: 200 });
  }

  // Mark it as the system's own work, so it is never offered as a clip for
  // another post or asked for a description.
  // A presenter video also records which look (outfit) it used.
  const lookId = typeof body.presenter?.lookId === "string" && /^[0-9a-f-]{36}$/i.test(body.presenter.lookId) ? body.presenter.lookId : null;
  await admin.from("media_assets").update({ tags: lookId ? [VIDEO_TAG, lookTag(lookId)] : [VIDEO_TAG], description: `The finished video for “${String(item.title).slice(0, 150)}”.` }).eq("id", assetId);
  if (body.presenter?.problem) {
    await admin.from("notifications").insert({
      brand_id: item.brand_id,
      type: "video",
      title: "Video made without you as presenter",
      body: `Your lip-sync could not be laid into the video (${String(body.presenter.problem).slice(0, 200)}), so this video has the usual pictures only. Regenerate the voiceover to try again.`,
      link: `/content/${body.contentId}`,
    });
  }
  // The lip-sync's parts are in the video now (or of no further use): removed
  // from storage. A new voiceover makes a new lip-sync.
  const lipsyncId = typeof body.presenter?.lipsyncId === "string" && /^[0-9a-f-]{36}$/i.test(body.presenter.lipsyncId) ? body.presenter.lipsyncId : null;
  if (lipsyncId) {
    try {
      const { removeParts } = await import("@/lib/media/presenter-lipsync");
      await removeParts(admin, { id: lipsyncId, brand_id: item.brand_id });
    } catch (error) {
      console.error(`lip-sync parts of ${body.contentId.slice(0, 8)}: ${error instanceof Error ? error.message : "not removed"}`);
    }
  }

  // The identical second copy in the other storage account: kept only once
  // both stored copies are proven identical to the file the worker made.
  if (body.mirror) {
    try {
      const { recordMirror } = await import("@/lib/storage/mirror");
      const fp = body.fingerprint;
      const kept = await recordMirror(admin, item.brand_id, body.contentId, { assetId, storage_path: body.storage_path, storage_target_id: body.storage_target_id ?? null }, body.mirror, fp ? { size: Number(fp.size), md5: String(fp.md5 ?? ""), sha256: fp.sha256, etag: fp.etag } : null, "video");
      if (!kept.ok) console.error(`second copy for ${body.contentId}: ${kept.reason}`);
    } catch (error) {
      console.error(`second copy for ${body.contentId}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }

  // The video's cover, sent to each channel as its thumbnail. The cover of an
  // earlier build of this video is no longer used, so its file is removed.
  if (body.cover?.storage_path) {
    try {
      const coverId = await registerGeneratedAsset(admin, item.brand_id, {
        storage_path: body.cover.storage_path,
        storage_target_id: body.cover.storage_target_id ?? null,
        external_id: null,
        name: `cover-${body.contentId}.jpg`,
        mime: "image/jpeg",
        size: Number(body.cover.size) > 0 ? Number(body.cover.size) : 0,
        uploadedBy: null,
      });
      await admin.from("media_assets").update({ tags: [COVER_TAG, coverOf(body.contentId)], description: `The cover of the video for “${String(item.title).slice(0, 150)}”.` }).eq("id", coverId);
      const { data: older } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", item.brand_id).contains("tags", [coverOf(body.contentId)]).neq("id", coverId);
      for (const asset of older ?? []) {
        try {
          await removeStored(admin, item.brand_id, asset);
        } catch {
          // A file that cannot be removed is left; the record still goes.
        }
      }
      if ((older ?? []).length > 0) await admin.from("media_assets").delete().in("id", (older ?? []).map((a) => a.id));
    } catch (error) {
      console.error(`cover for ${body.contentId}: ${error instanceof Error ? error.message : "could not be recorded"}`);
    }
  }

  // The Story parts (when the video is longer than a Story takes), tagged
  // with their order; the parts of an earlier build of this video go.
  try {
    const { recordPreview, recordStoryParts, recordTeaser } = await import("@/lib/media/story-parts-server");
    await recordStoryParts(admin, item.brand_id, body.contentId, String(item.title ?? ""), body.story);
    const teaserId = body.teaser ? await recordTeaser(admin, item.brand_id, body.contentId, String(item.title ?? ""), body.teaser) : null;
    // The teaser's identical second copy, proven identical before it is kept.
    if (teaserId && body.teaser?.storage_path) {
      const { recordMirror } = await import("@/lib/storage/mirror");
      const fp = body.teaser.fingerprint;
      await recordMirror(admin, item.brand_id, body.contentId, { assetId: teaserId, storage_path: body.teaser.storage_path, storage_target_id: body.teaser.storage_target_id ?? null }, body.teaser.mirror, fp ? { size: Number(fp.size), md5: String(fp.md5 ?? ""), sha256: fp.sha256, etag: fp.etag } : null, "teaser").catch((error) => console.error(`teaser second copy for ${body.contentId}: ${error instanceof Error ? error.message : "failed"}`));
    }
    if (body.preview) await recordPreview(admin, item.brand_id, body.contentId, body.preview);
  } catch (error) {
    console.error(`story parts for ${body.contentId}: ${error instanceof Error ? error.message : "could not be recorded"}`);
  }

  // What each scene shows is kept with the scene plan, so the post can say
  // when a scene has no picture, and why.
  const plan = Array.isArray(item.scene_plan) ? (item.scene_plan as Record<string, unknown>[]) : [];
  const pictures = Array.isArray(body.scenePictures) ? body.scenePictures : [];
  const values: Record<string, unknown> = { video_asset_id: assetId, render_status: "ready", render_error: null };
  const credits = Array.isArray(body.sceneCredits) ? body.sceneCredits : [];
  if (plan.length > 0 && pictures.length === plan.length && pictures.every(isScenePicture)) {
    values.scene_plan = plan.map((scene, index) => {
      const credit = typeof credits[index] === "string" ? (credits[index] as string).replace(/\s+/g, " ").trim().slice(0, 160) : "";
      const rest = { ...scene };
      delete (rest as { credit?: unknown }).credit;
      // Stock photos and stock clips keep their credit (Coverr's free tier
      // requires one in the caption of a post that uses its clip).
      return { ...rest, picture: pictures[index], ...((pictures[index] === "stock" || pictures[index] === "footage") && credit ? { credit } : {}) };
    });
  }
  await admin.from("content_items").update(values).eq("id", body.contentId);
  // The clip library: the clips this video used replace the ones its earlier
  // version used. They count once the post is scheduled or published.
  if (Array.isArray(body.sceneClips)) {
    try {
      const { clipUseFrom } = await import("@/lib/media/clip-library-core");
      const { recordClipUses } = await import("@/lib/media/clip-library");
      const pillarId = (item as { pillar_id?: string | null }).pillar_id;
      const { data: pillar } = pillarId ? await admin.from("content_pillars").select("name").eq("id", pillarId).maybeSingle() : { data: null };
      const uses = body.sceneClips.flatMap((raw, index) => {
        if (!raw) return [];
        const scene = (plan[index] ?? {}) as { narration?: unknown; caption?: unknown };
        const sentence = typeof scene.narration === "string" ? scene.narration : typeof scene.caption === "string" ? scene.caption : "";
        const use = clipUseFrom(raw, { sentence, topic: (pillar as { name?: string } | null)?.name ?? "" });
        return use ? [use] : [];
      });
      await recordClipUses(admin, item.brand_id as string, body.contentId, uses);
    } catch (error) {
      console.error(`clip library for ${body.contentId}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (body.capabilities && typeof body.capabilities === "object") {
    const c = body.capabilities;
    await admin.from("audit_logs").insert({ brand_id: item.brand_id, actor_type: "system", action: WORKER_CAPABILITIES_ACTION, entity_type: "brand", entity_id: item.brand_id, details: { stockVideoKey: c.stockVideoKey === true, aiPictures: c.aiPictures === true, aiPicturesUsedUp: c.aiPicturesUsedUp === true, at: new Date().toISOString() } }).then(() => undefined, () => undefined);
  }
  const missing = missingPicturesLine(pictures);
  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "video",
    title: missing ? "Video ready, but some scenes have no picture" : "Video ready to review",
    body: missing
      ? `"${item.title}" is assembled with captions, watermark and voiceover. ${missing}${body.picturesProblem ? ` Reason: ${String(body.picturesProblem).replace(/\s+/g, " ").slice(0, 160)}` : ""} Open the post and press “Re-render video” to try again.`
      : `"${item.title}" is assembled with captions, watermark and voiceover. Review and approve.`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, assetId });
}
