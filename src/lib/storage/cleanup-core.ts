// Which stored files the app made and no longer needs, kept apart from the
// database so the rules can be tested. Only the app's own videos and
// voiceovers are ever chosen: the owner's uploads, the brand kit, covers and
// slide pictures are never removed by a clean-up.

export const CLEANUP_SETTINGS_ACTION = "storage.cleanup_settings";
export const CLEANUP_RUN_ACTION = "storage.cleanup";

// Days after a post went out on all its channels before its video and
// voiceover may be removed; null keeps them.
export const PUBLISHED_DAY_CHOICES = [7, 30, 90] as const;
export type CleanupSettings = { auto: boolean; publishedDays: number | null };
export const DEFAULT_CLEANUP: CleanupSettings = { auto: false, publishedDays: null };

// A rejected post keeps its files this long, in case it is brought back.
export const REJECTED_GRACE_DAYS = 7;
// A video just made is recorded a moment before its post points to it.
export const NEW_FILE_GRACE_HOURS = 2;
// The automatic clean-up runs at most this often.
export const AUTO_EVERY_HOURS = 6;

export type CleanupGroup = "earlier" | "rejected" | "published";
export const CLEANUP_GROUPS: CleanupGroup[] = ["earlier", "rejected", "published"];

export type CleanAsset = {
  id: string;
  kind: string;
  title: string | null;
  size_bytes: number | null;
  tags: string[] | null;
  created_at: string;
  uploaded_by?: string | null;
  storage_path: string | null;
  storage_target_id: string | null;
  external_id?: string | null;
};
export type CleanPost = { id: string; status: string; updated_at: string; video_asset_id: string | null; voiceover_asset_id: string | null; slide_asset_ids: string[] | null };
export type CleanJob = { content_id: string; status: string; published_at: string | null; updated_at: string | null };
export type GroupPlan = { assets: CleanAsset[]; posts: string[]; bytes: number };
export type CleanupPlan = Record<CleanupGroup, GroupPlan>;

const VIDEO_TAG = "generated-video";
const PREVIEW_TAG = "video-preview";
const MIRROR_TAG = "video-mirror";
const MADE_NAME = /^(video|voiceover|preview)-[0-9a-f-]{36}\.(mp4|mp3)$/i;

// The app's own video, its light preview, or a voiceover: tagged as such, or
// named the way the app names them, and never uploaded by a person.
export function isAppVideoOrVoice(a: CleanAsset): boolean {
  if (a.uploaded_by) return false;
  if ((a.tags ?? []).includes("brand-kit")) return false;
  return (a.tags ?? []).includes(VIDEO_TAG) || (a.tags ?? []).includes(PREVIEW_TAG) || (a.tags ?? []).includes(MIRROR_TAG) || MADE_NAME.test(a.title ?? "");
}

// The post a second copy belongs to (its "mirror-post:" tag).
const mirrorOfPost = (a: CleanAsset): string | null => (a.tags ?? []).find((t) => t.startsWith("mirror-post:"))?.slice("mirror-post:".length) ?? null;

// The post a light preview belongs to (its "preview-of:" tag).
const previewOf = (a: CleanAsset): string | null => (a.tags ?? []).find((t) => t.startsWith("preview-of:"))?.slice("preview-of:".length) ?? null;

export function parseCleanupSettings(details: unknown): CleanupSettings {
  const d = (details ?? {}) as { auto?: unknown; publishedDays?: unknown };
  const days = Number(d.publishedDays);
  return {
    auto: d.auto === true,
    publishedDays: (PUBLISHED_DAY_CHOICES as readonly number[]).includes(days) ? days : null,
  };
}

const empty = (): GroupPlan => ({ assets: [], posts: [], bytes: 0 });

// The files each group would remove now. `keep`: ids something else points to
// (the brand kit, a campaign's own media), never removed.
export function planCleanup(input: { assets: CleanAsset[]; posts: CleanPost[]; jobs: CleanJob[]; keep: Set<string>; settings: CleanupSettings; now: number }): CleanupPlan {
  const { assets, posts, jobs, keep, settings, now } = input;
  const plan: CleanupPlan = { earlier: empty(), rejected: empty(), published: empty() };
  const users = new Map<string, CleanPost[]>();
  for (const p of posts) {
    for (const id of [p.video_asset_id, p.voiceover_asset_id, ...(p.slide_asset_ids ?? [])]) {
      if (id) users.set(id, [...(users.get(id) ?? []), p]);
    }
  }
  const jobsOf = new Map<string, CleanJob[]>();
  for (const j of jobs) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  // A published post whose every channel went out, and when the last one did.
  const outSince = (p: CleanPost): number | null => {
    const list = jobsOf.get(p.id) ?? [];
    if (list.length === 0 || list.some((j) => j.status !== "published" && j.status !== "canceled")) return null;
    const times = list.filter((j) => j.status === "published").map((j) => Date.parse(j.published_at ?? j.updated_at ?? ""));
    if (times.length === 0 || times.some((t) => Number.isNaN(t))) return null;
    return Math.max(...times);
  };
  const add = (group: CleanupGroup, a: CleanAsset, postIds: string[]) => {
    plan[group].assets.push(a);
    plan[group].bytes += Number(a.size_bytes ?? 0);
    for (const id of postIds) if (!plan[group].posts.includes(id)) plan[group].posts.push(id);
  };
  for (const a of assets) {
    if (!isAppVideoOrVoice(a) || keep.has(a.id) || !a.storage_path) continue;
    // A second copy is only for going out: once its post is published (or
    // gone), it is an earlier file to remove; with a rejected post, it goes too.
    const copyOf = mirrorOfPost(a);
    if (copyOf) {
      const post = posts.find((p) => p.id === copyOf);
      if (!post || post.status === "published") {
        if (now - Date.parse(a.created_at) > NEW_FILE_GRACE_HOURS * 3_600_000) add("earlier", a, post ? [post.id] : []);
      } else if (post.status === "rejected" && now - Date.parse(post.updated_at) > REJECTED_GRACE_DAYS * 86_400_000) {
        add("rejected", a, [post.id]);
      }
      continue;
    }
    // A preview goes with its post's video: kept while the post keeps it.
    const owner = previewOf(a);
    const by = owner ? posts.filter((p) => p.id === owner && Boolean(p.video_asset_id)) : (users.get(a.id) ?? []);
    if (by.length === 0) {
      if (now - Date.parse(a.created_at) > NEW_FILE_GRACE_HOURS * 3_600_000) add("earlier", a, []);
      continue;
    }
    if (by.every((p) => p.status === "rejected" && now - Date.parse(p.updated_at) > REJECTED_GRACE_DAYS * 86_400_000)) {
      add("rejected", a, by.map((p) => p.id));
      continue;
    }
    if (settings.publishedDays && by.every((p) => p.status === "published")) {
      const since = by.map(outSince);
      if (since.every((t) => t !== null && now - t > settings.publishedDays! * 86_400_000)) add("published", a, by.map((p) => p.id));
    }
  }
  return plan;
}

export function mbText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(bytes > 0 ? 0.1 : 0, Math.round((bytes / 1024 ** 2) * 10) / 10)} MB`;
}
