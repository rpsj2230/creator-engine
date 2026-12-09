import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { registerGeneratedAsset, removeStored } from "@/lib/storage";
import { LOOK_MAX_TRIES, lookTag, lookWaiting, PRESENTER_TAG, withLookChange } from "@/lib/media/presenter-core";
import { loadPresenter, updatePresenter } from "@/lib/media/presenter";

export const maxDuration = 60;

type Stored = { storage_path?: string; storage_target_id?: string | null; size?: number };
type Body = {
  brandId?: string;
  lookId?: string;
  ok?: boolean;
  hd?: Stored | null;
  data?: Stored | null;
  error?: string;
  // The failure may pass (a dropped connection, a run cut short): try again.
  retry?: boolean;
  frames?: number;
  seconds?: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The worker reports a prepared look here: the two files are recorded, marked
// as the presenter's (never offered as a scene picture), and the look becomes
// ready for videos. A look prepared again replaces its earlier files.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { brandId, lookId } = body;
  if (!brandId || !lookId || !UUID.test(brandId) || !UUID.test(lookId)) return NextResponse.json({ error: "Missing brandId or lookId" }, { status: 400 });

  const admin = createAdminClient();
  const { data: kit } = await admin.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const look = parseIdentity((kit as { identity?: unknown } | null)?.identity).presenter.looks.find((l) => l.id === lookId);
  // Removed (or prepared again) while the worker was busy: its files are not kept.
  if (!look || look.status !== "preparing") return NextResponse.json({ ok: true, stale: true });

  const notify = (title: string, text: string) => admin.from("notifications").insert({ brand_id: brandId, type: "video", title, body: text, link: "/settings#presenter" });

  if (!body.ok || !body.hd?.storage_path || !body.data?.storage_path) {
    const reason = (body.error ?? "no reason was given").slice(0, 300);
    const again = body.retry === true && look.tries < LOOK_MAX_TRIES;
    await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: again ? "waiting" : "failed", error: reason }));
    if (!again) await notify(`Look “${look.label}” could not be prepared`, `${reason}. Settings → Presenter → Prepare again, or try a different clip.`);
    await startIfMoreWaiting(admin, brandId);
    return NextResponse.json({ ok: true, retry: again });
  }

  let hdAssetId: string;
  let dataAssetId: string;
  try {
    const record = (file: Stored, name: string, mime: string) =>
      registerGeneratedAsset(admin, brandId, { storage_path: file.storage_path as string, storage_target_id: file.storage_target_id ?? null, name, mime, size: Number(file.size) > 0 ? Number(file.size) : 0, uploadedBy: null });
    hdAssetId = await record(body.hd, `presenter-look-${lookId}.mp4`, "video/mp4");
    dataAssetId = await record(body.data, `presenter-face-${lookId}.npz`, "application/octet-stream");
    const description = `Your look “${look.label}”, prepared for the presenter.`;
    await admin.from("media_assets").update({ tags: [PRESENTER_TAG, lookTag(lookId)], description }).in("id", [hdAssetId, dataAssetId]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the look's files.";
    await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: "waiting", error: message.slice(0, 300) }));
    return NextResponse.json({ error: message }, { status: 200 });
  }

  const earlier = [look.hdAssetId, look.dataAssetId].filter((id): id is string => Boolean(id) && id !== hdAssetId && id !== dataAssetId);
  await updatePresenter(admin, brandId, (p) => withLookChange(p, lookId, { status: "ready", hdAssetId, dataAssetId, error: null, preparedAt: new Date().toISOString() }));

  // The files of an earlier preparation of this look are no longer needed.
  if (earlier.length > 0) {
    const { data: old } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").in("id", earlier).eq("brand_id", brandId);
    for (const row of (old ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]) {
      try {
        await removeStored(admin, brandId, row);
        await admin.from("media_assets").delete().eq("id", row.id);
      } catch (error) {
        console.error(`old look file ${row.id.slice(0, 8)}: ${error instanceof Error ? error.message : "not removed"}`);
      }
    }
  }
  const length = Number(body.seconds) > 0 ? ` (${Math.round(Number(body.seconds))} seconds of you)` : "";
  await notify(`Look “${look.label}” is ready`, `Prepared for the presenter${length}. It now takes turns with your other looks in new videos.`);
  await startIfMoreWaiting(admin, brandId);
  return NextResponse.json({ ok: true, hdAssetId, dataAssetId });
}

// Another look waiting: a new run takes it (a run prepares one or two).
async function startIfMoreWaiting(admin: ReturnType<typeof createAdminClient>, brandId: string): Promise<void> {
  try {
    if (!lookWaiting(await loadPresenter(admin, brandId))) return;
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker({ now: true });
  } catch (error) {
    console.error(`start the worker for the next look: ${error instanceof Error ? error.message : "failed"}`);
  }
}
