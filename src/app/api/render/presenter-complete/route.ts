import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { registerGeneratedAsset, removeStored } from "@/lib/storage";
import { LOOK_MAX_TRIES, lookTag, lookWaiting, parseFace, photoWaiting, PRESENTER_TAG, readyPhotos, withLookChange, withPhotoChange, type FacePlace } from "@/lib/media/presenter-core";
import { loadPresenter, updatePresenter } from "@/lib/media/presenter";

export const maxDuration = 60;

type Stored = { storage_path?: string; storage_target_id?: string | null; size?: number };
type Body = {
  brandId?: string;
  // A look, or a photo for covers: one of the two.
  lookId?: string;
  photoId?: string;
  ok?: boolean;
  hd?: Stored | null;
  data?: Stored | null;
  // The 16:9 close-up (for long videos), the cut-out and the whole calm
  // frame (for covers): each may be missing when only that step failed; the
  // look still serves shorts.
  wideHd?: Stored | null;
  wideData?: Stored | null;
  cutout?: Stored | null;
  // A look's calm frame, or the photo itself (turned upright, at most 2160
  // pixels on its long side).
  still?: Stored | null;
  // Where the face is in the still and in the cut-out (FacePlace).
  stillFace?: unknown;
  cutoutFace?: unknown;
  // Why an extra (the close-up, the cut-out, the still) could not be made.
  extrasError?: string;
  error?: string;
  // The failure may pass (a dropped connection, a run cut short): try again.
  retry?: boolean;
  // Not tried at all: a download was refused to keep today's allowance for
  // the posts due. The work waits, the try is not counted, no run is started.
  wait?: boolean;
  frames?: number;
  seconds?: number;
};

type Admin = ReturnType<typeof createAdminClient>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The worker reports a prepared look or photo here. A look's files are
// recorded, marked as the presenter's (never offered as a scene picture), and
// the look becomes ready for videos: short ones with the 9:16 files, long
// ones once the 16:9 close-up is there too, covers once the calm frame or the
// cut-out is (with where the face is in each). A photo becomes ready for
// covers with the photo itself and where the face is in it; its cut-out is an
// extra. Prepared again, either replaces its earlier files.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { brandId, lookId, photoId } = body;
  if (!brandId || !UUID.test(brandId)) return NextResponse.json({ error: "Missing brandId" }, { status: 400 });
  if (photoId && UUID.test(photoId) && !lookId) return photoReport(createAdminClient(), brandId, photoId, body);
  if (!lookId || !UUID.test(lookId)) return NextResponse.json({ error: "Missing lookId or photoId" }, { status: 400 });
  return lookReport(createAdminClient(), brandId, lookId, body);
}

const notifier = (admin: Admin, brandId: string) => (title: string, text: string) => admin.from("notifications").insert({ brand_id: brandId, type: "video", title, body: text, link: "/settings#presenter" });

const recorder = (admin: Admin, brandId: string) => (file: Stored, name: string, mime: string) =>
  registerGeneratedAsset(admin, brandId, { storage_path: file.storage_path as string, storage_target_id: file.storage_target_id ?? null, name, mime, size: Number(file.size) > 0 ? Number(file.size) : 0, uploadedBy: null });

// An uploaded file that is of no use (a still without its face's place):
// removed now rather than left behind in the storage.
async function dropUpload(admin: Admin, brandId: string, file: Stored | null | undefined): Promise<void> {
  if (!file?.storage_path) return;
  try {
    await removeStored(admin, brandId, { storage_path: file.storage_path, storage_target_id: file.storage_target_id ?? null, external_id: null });
  } catch {
    // Left in the storage; nothing points at it.
  }
}

// The files of an earlier preparation are no longer needed.
async function removeEarlier(admin: Admin, brandId: string, ids: string[], what: string): Promise<void> {
  if (ids.length === 0) return;
  const { data: old } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").in("id", ids).eq("brand_id", brandId);
  for (const row of (old ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]) {
    try {
      await removeStored(admin, brandId, row);
      await admin.from("media_assets").delete().eq("id", row.id);
    } catch (error) {
      console.error(`old ${what} file ${row.id.slice(0, 8)}: ${error instanceof Error ? error.message : "not removed"}`);
    }
  }
}

async function lookReport(admin: Admin, brandId: string, lookId: string, body: Body) {
  const look = (await loadPresenter(admin, brandId)).looks.find((l) => l.id === lookId);
  // Removed (or prepared again) while the worker was busy: its files are not kept.
  if (!look || look.status !== "preparing") return NextResponse.json({ ok: true, stale: true });
  const notify = notifier(admin, brandId);

  if (!body.ok && body.wait === true) {
    await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: "waiting", tries: Math.max(0, look.tries - 1), error: null }));
    return NextResponse.json({ ok: true, waiting: true });
  }
  if (!body.ok || !body.hd?.storage_path || !body.data?.storage_path) {
    const reason = (body.error ?? "no reason was given").slice(0, 300);
    const again = body.retry === true && look.tries < LOOK_MAX_TRIES;
    await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: again ? "waiting" : "failed", error: reason }));
    if (!again) await notify(`Look “${look.label}” could not be prepared`, `${reason}. Settings → Presenter → Prepare again, or try a different clip.`);
    await startIfMoreWaiting(admin, brandId);
    return NextResponse.json({ ok: true, retry: again });
  }

  // The whole frame is of use to a cover only with its face's place.
  const stillFace = parseFace(body.stillFace);
  if (body.still?.storage_path && !stillFace) await dropUpload(admin, brandId, body.still);
  let hdAssetId: string;
  let dataAssetId: string;
  let wideHdAssetId: string | null = null;
  let wideDataAssetId: string | null = null;
  let cutoutAssetId: string | null = null;
  let stillAssetId: string | null = null;
  try {
    const record = recorder(admin, brandId);
    hdAssetId = await record(body.hd, `presenter-look-${lookId}.mp4`, "video/mp4");
    dataAssetId = await record(body.data, `presenter-face-${lookId}.npz`, "application/octet-stream");
    if (body.wideHd?.storage_path && body.wideData?.storage_path) {
      wideHdAssetId = await record(body.wideHd, `presenter-look-wide-${lookId}.mp4`, "video/mp4");
      wideDataAssetId = await record(body.wideData, `presenter-face-wide-${lookId}.npz`, "application/octet-stream");
    }
    if (body.cutout?.storage_path) cutoutAssetId = await record(body.cutout, `presenter-cutout-${lookId}.png`, "image/png");
    if (body.still?.storage_path && stillFace) stillAssetId = await record(body.still, `presenter-still-${lookId}.jpg`, "image/jpeg");
    const description = `Your look “${look.label}”, prepared for the presenter.`;
    const ids = [hdAssetId, dataAssetId, wideHdAssetId, wideDataAssetId, cutoutAssetId, stillAssetId].filter((id): id is string => Boolean(id));
    await admin.from("media_assets").update({ tags: [PRESENTER_TAG, lookTag(lookId)], description }).in("id", ids);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the look's files.";
    await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: "waiting", error: message.slice(0, 300) }));
    return NextResponse.json({ error: message }, { status: 200 });
  }

  const cutoutFace: FacePlace | null = cutoutAssetId ? parseFace(body.cutoutFace) : null;
  const fresh = new Set([hdAssetId, dataAssetId, wideHdAssetId, wideDataAssetId, cutoutAssetId, stillAssetId]);
  const earlier = [look.hdAssetId, look.dataAssetId, look.wideHdAssetId, look.wideDataAssetId, look.cutoutAssetId, look.stillAssetId].filter((id): id is string => Boolean(id) && !fresh.has(id));
  const missing = [
    !wideHdAssetId ? "the 16:9 close-up for long videos" : null,
    !cutoutAssetId ? "the cut-out for covers" : null,
    !stillAssetId ? "the whole frame for covers" : null,
  ].filter(Boolean);
  const listed = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}` : (missing[0] ?? "");
  const note = listed ? `${wideHdAssetId ? "Made for videos" : "Made for short videos"}; ${listed} could not be made${body.extrasError ? ` (${body.extrasError.slice(0, 200)})` : ""}.` : null;
  await updatePresenter(admin, brandId, (p) =>
    withLookChange(p, lookId, { status: "ready", hdAssetId, dataAssetId, wideHdAssetId, wideDataAssetId, cutoutAssetId, cutoutFace, stillAssetId, stillFace: stillAssetId ? stillFace : null, error: note, preparedAt: new Date().toISOString() }),
  );
  await removeEarlier(admin, brandId, earlier, "look");
  const length = Number(body.seconds) > 0 ? ` (${Math.round(Number(body.seconds))} seconds of you)` : "";
  await notify(`Look “${look.label}” is ready`, `Prepared for the presenter${length}. It now takes turns with your other looks in new videos.${note ? ` ${note} Prepare it again in Settings → Presenter to try once more.` : ""}`);
  await startIfMoreWaiting(admin, brandId);
  return NextResponse.json({ ok: true, hdAssetId, dataAssetId });
}

async function photoReport(admin: Admin, brandId: string, photoId: string, body: Body) {
  const photo = (await loadPresenter(admin, brandId)).photos.find((x) => x.id === photoId);
  // Removed (or prepared again) while the worker was busy: its files are not kept.
  if (!photo || photo.status !== "preparing") return NextResponse.json({ ok: true, stale: true });
  const notify = notifier(admin, brandId);

  if (!body.ok && body.wait === true) {
    await updatePresenter(admin, brandId, (p) => withPhotoChange(p, photoId, { status: "waiting", tries: Math.max(0, photo.tries - 1), error: null }));
    return NextResponse.json({ ok: true, waiting: true });
  }
  // A photo is ready with itself and where the face is in it.
  const stillFace = parseFace(body.stillFace);
  if (!body.ok || !body.still?.storage_path || !stillFace) {
    if (body.ok) {
      await dropUpload(admin, brandId, body.still);
      await dropUpload(admin, brandId, body.cutout);
    }
    const reason = (body.ok ? "the face's place in the photo was not reported" : (body.error ?? "no reason was given")).slice(0, 300);
    const again = body.retry === true && photo.tries < LOOK_MAX_TRIES;
    await updatePresenter(admin, brandId, (p) => withPhotoChange(p, photoId, { status: again ? "waiting" : "failed", error: reason }));
    if (!again) await notify(`Photo “${photo.label}” could not be prepared`, `${reason}. Settings → Presenter → Prepare again, or try a different photo.`);
    await startIfMoreWaiting(admin, brandId, true);
    return NextResponse.json({ ok: true, retry: again });
  }

  // The cut-out is of use only with its face's place (an extra: covers use
  // the whole photo without it).
  const cutoutFace = parseFace(body.cutoutFace);
  if (body.cutout?.storage_path && !cutoutFace) await dropUpload(admin, brandId, body.cutout);
  let stillAssetId: string;
  let cutoutAssetId: string | null = null;
  try {
    const record = recorder(admin, brandId);
    stillAssetId = await record(body.still, `presenter-photo-${photoId}.jpg`, "image/jpeg");
    if (body.cutout?.storage_path && cutoutFace) cutoutAssetId = await record(body.cutout, `presenter-photo-cutout-${photoId}.png`, "image/png");
    const ids = [stillAssetId, cutoutAssetId].filter((id): id is string => Boolean(id));
    await admin.from("media_assets").update({ tags: [PRESENTER_TAG, `photo:${photoId}`], description: `Your photo “${photo.label}”, prepared for covers.` }).in("id", ids);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the photo's files.";
    await updatePresenter(admin, brandId, (p) => withPhotoChange(p, photoId, { status: "waiting", error: message.slice(0, 300) }));
    return NextResponse.json({ error: message }, { status: 200 });
  }

  const fresh = new Set([stillAssetId, cutoutAssetId]);
  const earlier = [photo.stillAssetId, photo.cutoutAssetId].filter((id): id is string => Boolean(id) && !fresh.has(id));
  const note = cutoutAssetId ? null : `Ready for covers with the whole photo; the cut-out could not be made${body.extrasError ? ` (${body.extrasError.slice(0, 200)})` : ""}.`;
  await updatePresenter(admin, brandId, (p) =>
    withPhotoChange(p, photoId, { status: "ready", stillAssetId, stillFace, cutoutAssetId, cutoutFace: cutoutAssetId ? cutoutFace : null, error: note, preparedAt: new Date().toISOString() }),
  );
  await removeEarlier(admin, brandId, earlier, "photo");
  await startIfMoreWaiting(admin, brandId, true);
  return NextResponse.json({ ok: true, stillAssetId, cutoutAssetId });
}

// Another look or photo waiting: the presenter workflow takes it (its jobs go
// on to the next piece of work while they have time; a new run is started
// anyway, in case this one is near its end). After a photo, once none waits
// or is being prepared, the owner is told once how many are ready (one note
// for the lot rather than one a photo).
async function startIfMoreWaiting(admin: Admin, brandId: string, afterPhoto = false): Promise<void> {
  try {
    const presenter = await loadPresenter(admin, brandId);
    if (afterPhoto && !photoWaiting(presenter) && !presenter.photos.some((x) => x.status === "preparing")) {
      const ready = readyPhotos(presenter).length;
      if (ready > 0) {
        await notifier(admin, brandId)(
          ready === 1 ? "Your photo is ready for covers" : `${ready} photos are ready for covers`,
          "Covers of your videos can now show you from these photos, taking turns with your looks (Settings → Presenter).",
        );
      }
    }
    if (!lookWaiting(presenter) && !photoWaiting(presenter)) return;
    const { startPresenterRun } = await import("@/lib/media/presenter-lipsync");
    await startPresenterRun();
  } catch (error) {
    console.error(`start the worker for the next look or photo: ${error instanceof Error ? error.message : "failed"}`);
  }
}
