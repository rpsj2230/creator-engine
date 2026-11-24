import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAssetBytes, signedAssetUrl } from "@/lib/storage/fetch";
import { srtFromScenes } from "@/lib/media/srt";
import { linkedinCommentary, parseTokens, PLATFORM_LABEL, postLink, slidesSentId, SLIDES_SENT, socialCaption, tokenExpired, youtubeSnippet, type SocialPlatform } from "./core";
import { markEnded } from "./health";
import { isEndedMessage, isMetaReconnectError, LINKEDIN_RECONNECT_MESSAGE, META_RECONNECT_MESSAGE } from "./health-core";
import { publishLinkedInImages, publishLinkedInVideo } from "./linkedin";
import { refreshIfNeeded } from "./oauth";
import { uploadYouTubeCaption, uploadYouTubeVideo } from "./youtube";
import { instagramHost, instagramPermalink, publishFacebookPhotos, publishFacebookVideo, publishInstagramImages, publishInstagramReel } from "./meta";
import { hasSlides } from "@/lib/media/slides-queue";
import { partsFor } from "@/lib/content/default-channels";
import { dateInZone, parseSchedule } from "@/lib/content/posting-schedule";
import { readCarouselVideo } from "@/lib/content/default-channels-server";
import { parseIdentity, withBrandHashtags, withSignOff } from "@/lib/brand-kit/identity";

type Admin = ReturnType<typeof createAdminClient>;

type JobRow = { id: string; brand_id: string; content_id: string; platform: SocialPlatform; attempts: number; external_post_id?: string | null };

// A post whose video is still being made waits for it, so the video goes out
// with the post rather than being left behind. It is looked at again every
// quarter of an hour; after a few hours what is ready is published anyway.
const VIDEO_WAIT_MS = 15 * 60_000;
const VIDEO_WAIT_TRIES = 24;
const VIDEO_BEING_MADE = ["voicing", "voiced", "rendering"];
export const WAITING_FOR_VIDEO = "Waiting for the video to finish; it goes out as soon as it is ready.";
class WaitForVideo extends Error {}

// Publishes one post to one platform. Throws on failure with a readable
// message. A sign-in the service no longer accepts is recorded, so the owner
// is told once and the Channels page and the System check say so.
type Published = { id: string; url: string | null };

async function publishOne(admin: Admin, job: JobRow): Promise<Published> {
  let connId: string | null = null;
  try {
    return await publishWith(admin, job, (id) => (connId = id));
  } catch (error) {
    let message = error instanceof Error ? error.message : "Publish failed";
    if ((job.platform === "facebook" || job.platform === "instagram") && isMetaReconnectError(message)) message = META_RECONNECT_MESSAGE;
    if (connId && isEndedMessage(message)) await markEnded(admin, { id: connId, brand_id: job.brand_id }, new Date(), job.platform);
    throw message === (error instanceof Error ? error.message : "") ? error : new Error(message);
  }
}

async function publishWith(admin: Admin, job: JobRow, noteConnection: (id: string) => void): Promise<Published> {
  const { data: item } = await admin
    .from("content_items")
    .select("id, title, caption, hashtags, status, format, video_asset_id, render_status, scene_plan, language")
    .eq("id", job.content_id)
    .maybeSingle();
  if (!item) throw new Error("Post not found.");
  if (item.status !== "approved" && item.status !== "published") throw new Error("Only approved posts are published.");
  // A carousel or image post goes to Instagram, Facebook and LinkedIn as its
  // slide images, and a carousel's own video goes beside it as a second post
  // (unless turned off in Settings). YouTube always takes the video. (The
  // slide column arrives with migration 0025; before it there are none.)
  let slideIds: string[] = [];
  if (hasSlides(item.format) && job.platform !== "youtube") {
    const { data: slideRow } = await admin.from("content_items").select("slide_asset_ids").eq("id", job.content_id).maybeSingle();
    slideIds = Array.isArray(slideRow?.slide_asset_ids) ? (slideRow.slide_asset_ids as string[]) : [];
  }
  const isCarousel = String(item.format ?? "").trim().toLowerCase() === "carousel";
  const alsoVideo = isCarousel && (await readCarouselVideo(admin, job.brand_id));
  const videoReady = Boolean(item.video_asset_id);
  const videoComing = !videoReady && VIDEO_BEING_MADE.includes(String(item.render_status ?? ""));
  const parts = partsFor(job.platform, { hasVideo: videoReady || videoComing, slideCount: slideIds.length, asSlides: slideIds.length > 0, alsoVideo });
  if (parts.video && !videoReady) {
    if (videoComing && job.attempts < VIDEO_WAIT_TRIES) throw new WaitForVideo(WAITING_FOR_VIDEO);
    parts.video = false; // waited long enough: what is ready goes out
  }
  if (!parts.slides && !parts.video) {
    throw new Error(hasSlides(item.format) && job.platform !== "youtube" ? "The slide images are not ready yet. Create them on the post page, then publish." : "No assembled video to publish yet.");
  }

  const { data: conn } = await admin
    .from("social_connections")
    .select("id, external_id, enabled")
    .eq("brand_id", job.brand_id)
    .eq("platform", job.platform)
    .maybeSingle();
  if (!conn || !conn.enabled) throw new Error(`No connected ${job.platform} account.`);
  noteConnection(conn.id as string);

  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  let tokens = parseTokens((secret as string) ?? null);
  if (!tokens) throw new Error(`The ${job.platform} connection needs to be reconnected.`);
  // A LinkedIn sign-in cannot be renewed by the app: once it has run out,
  // the owner connects again.
  if (job.platform === "linkedin" && tokenExpired(tokens)) throw new Error(LINKEDIN_RECONNECT_MESSAGE);
  // Refresh (YouTube) and persist if it changed.
  const refreshed = await refreshIfNeeded(job.platform, tokens);
  if (refreshed.accessToken !== tokens.accessToken) {
    await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(refreshed) });
    tokens = refreshed;
  }

  // The post's id, and its public address where one can be had, so the post
  // page can link to it.
  const account = (conn.external_id as string | null) ?? null;
  const accessToken = tokens.accessToken;
  // Instagram signed in with its own login is reached on Instagram's host.
  const igHost = instagramHost(tokens.login);
  const done = async (id: string): Promise<Published> => ({ id, url: job.platform === "instagram" ? await instagramPermalink(id, accessToken, fetch, igHost) : postLink(job.platform, id, account) });

  // The brand's own hashtags and sign-off are added to every post. (The
  // identity column arrives with migration 0028; before it nothing is added.)
  const { data: kitRow } = await admin.from("brand_kits").select("identity").eq("brand_id", job.brand_id).maybeSingle();
  const identity = parseIdentity((kitRow as { identity?: unknown } | null)?.identity);
  const hashtags = withBrandHashtags((item.hashtags ?? []) as string[], identity);
  const caption = socialCaption(withSignOff(item.caption ?? "", identity), hashtags);

  if (job.platform === "youtube") {
    const video = await fetchAssetBytes(admin, item.video_asset_id);
    if (!video) throw new Error("Could not read the video file.");
    const { snippet, status } = youtubeSnippet({ title: item.title, caption: item.caption ?? "", hashtags });
    const videoId = await uploadYouTubeVideo({ accessToken: tokens.accessToken, video: video.bytes, snippet, status });
    // Best-effort caption track so viewers can switch/auto-translate (e.g. Hindi).
    try {
      const scenes = Array.isArray(item.scene_plan) ? (item.scene_plan as { caption: string; narration?: string; seconds: number }[]) : [];
      const srt = srtFromScenes(scenes);
      if (srt) {
        const hindi = /hindi|[ऀ-ॿ]/i.test(item.language ?? "");
        await uploadYouTubeCaption(tokens.accessToken, { videoId, language: hindi ? "hi" : "en", name: hindi ? "Hindi" : "English", srt });
      }
    } catch (error) {
      console.error(`youtube caption upload: ${error instanceof Error ? error.message : "failed"}`);
    }
    return done(videoId);
  }

  if (!conn.external_id) throw new Error(`The ${job.platform} connection is missing its account id; reconnect it.`);
  const externalId = conn.external_id as string;
  const commentary = linkedinCommentary(withSignOff(item.caption ?? "", identity), hashtags);

  // The slide images as one post.
  const sendSlides = async (): Promise<Published> => {
    // LinkedIn takes the files themselves (from any storage), on the member's own profile.
    if (job.platform === "linkedin") {
      const images: { bytes: ArrayBuffer; mime: string; altText: string }[] = [];
      for (const [index, assetId] of slideIds.entries()) {
        const image = await fetchAssetBytes(admin, assetId);
        if (!image) throw new Error(`Could not read slide image ${index + 1}.`);
        images.push({ bytes: image.bytes, mime: image.mime, altText: `${item.title} (${index + 1} of ${slideIds.length})` });
      }
      return done(await publishLinkedInImages({ token: accessToken, memberId: externalId, images, commentary }));
    }
    // Facebook and Instagram pull the files from public URLs.
    const urls: string[] = [];
    for (const assetId of slideIds) {
      const link = await signedAssetUrl(admin, assetId);
      if (!link) throw new Error("This platform needs the images on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
      urls.push(link);
    }
    return done(
      job.platform === "facebook"
        ? await publishFacebookPhotos({ pageId: externalId, pageToken: accessToken, imageUrls: urls, caption })
        : await publishInstagramImages({ igUserId: externalId, token: accessToken, imageUrls: urls, caption, graph: igHost }),
    );
  };

  // The video as one post.
  const sendVideo = async (): Promise<Published> => {
    if (job.platform === "linkedin") {
      const video = await fetchAssetBytes(admin, item.video_asset_id);
      if (!video) throw new Error("Could not read the video file.");
      return done(await publishLinkedInVideo({ token: accessToken, memberId: externalId, bytes: video.bytes, title: item.title ?? "", commentary }));
    }
    // Facebook / Instagram pull the file from a public URL.
    const url = await signedAssetUrl(admin, item.video_asset_id);
    if (!url) throw new Error("This platform needs the video on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
    if (job.platform === "facebook") return done(await publishFacebookVideo({ pageId: externalId, pageToken: accessToken, videoUrl: url, caption }));
    return done(await publishInstagramReel({ igUserId: externalId, token: accessToken, videoUrl: url, caption, graph: igHost }));
  };

  if (parts.slides && parts.video) {
    // Two posts. The carousel goes first and is recorded at once, so a retry
    // after the video failed sends only the video.
    let first: Published;
    const sentBefore = slidesSentId(job.external_post_id);
    if (sentBefore) {
      const { data: row, error } = await admin.from("publish_jobs").select("post_url").eq("id", job.id).maybeSingle();
      first = { id: sentBefore, url: error ? postLink(job.platform, sentBefore, account) : ((row as { post_url?: string | null } | null)?.post_url ?? postLink(job.platform, sentBefore, account)) };
    } else {
      first = await sendSlides();
      const { error } = await admin.from("publish_jobs").update({ external_post_id: `${SLIDES_SENT}${first.id}`, post_url: first.url }).eq("id", job.id);
      if (error) await admin.from("publish_jobs").update({ external_post_id: `${SLIDES_SENT}${first.id}` }).eq("id", job.id);
    }
    let second: Published;
    try {
      second = await sendVideo();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "failed";
      throw new Error(`The carousel is published; the video was not: ${reason}`);
    }
    return { id: `${first.id} ${second.id}`, url: [first.url ?? "", second.url ?? ""].join("\n").trim() ? `${first.url ?? ""}\n${second.url ?? ""}` : null };
  }
  return parts.slides ? sendSlides() : sendVideo();
}

// Once every channel a post was scheduled for has published it, the post
// itself is marked published. While one is still waiting or has failed, it
// stays approved, so the failed channel can be tried again.
// Its calendar date becomes the day it went out (in the audience's time
// zone), so a post published early, late or without a date shows on the
// calendar where it actually appeared.
async function markPostPublished(admin: Admin, contentId: string, brandId: string): Promise<void> {
  const { data: rows } = await admin.from("publish_jobs").select("status").eq("content_id", contentId);
  const live = ((rows ?? []) as { status: string }[]).filter((row) => row.status !== "canceled");
  if (live.length === 0 || live.some((row) => row.status !== "published")) return;
  const { data: brand } = await admin.from("brands").select("timezone, posting_schedule").eq("id", brandId).maybeSingle();
  const row = brand as { timezone?: string | null; posting_schedule?: unknown } | null;
  const zone = parseSchedule(row?.posting_schedule ?? null, row?.timezone ?? "Asia/Kolkata").timezone;
  await admin.from("content_items").update({ status: "published", proposed_date: dateInZone(new Date(), zone) }).eq("id", contentId).eq("status", "approved");
}

// Posts published before they were dated on publishing have no calendar date
// and sit under "Without a date". Each is given the day it first went out.
// Cheap and idempotent; runs with the publisher.
export async function datePublishedPosts(admin: Admin = createAdminClient()): Promise<number> {
  const { data: undated } = await admin.from("content_items").select("id, brand_id").eq("status", "published").is("proposed_date", null).limit(25);
  let dated = 0;
  for (const post of (undated ?? []) as { id: string; brand_id: string }[]) {
    const full = await admin.from("publish_jobs").select("published_at, updated_at").eq("content_id", post.id).eq("status", "published");
    const rows = (full.error ? (await admin.from("publish_jobs").select("updated_at").eq("content_id", post.id).eq("status", "published")).data : full.data) ?? [];
    const first = (rows as { published_at?: string | null; updated_at?: string | null }[]).map((r) => r.published_at ?? r.updated_at).filter((t): t is string => Boolean(t)).sort()[0];
    if (!first) continue;
    const { data: brand } = await admin.from("brands").select("timezone, posting_schedule").eq("id", post.brand_id).maybeSingle();
    const row = brand as { timezone?: string | null; posting_schedule?: unknown } | null;
    const zone = parseSchedule(row?.posting_schedule ?? null, row?.timezone ?? "Asia/Kolkata").timezone;
    const { error } = await admin.from("content_items").update({ proposed_date: dateInZone(new Date(first), zone) }).eq("id", post.id).is("proposed_date", null);
    if (!error) dated++;
  }
  return dated;
}

// Drains due publish jobs. Each job is claimed, attempted, and marked
// published or failed. Called on a schedule by /api/cron/publish.
export async function processPublishQueue(limit = 3, opts: { contentId?: string } = {}): Promise<{ attempted: number; published: number; failed: number }> {
  const admin = createAdminClient();
  let query = admin
    .from("publish_jobs")
    .select("id, brand_id, content_id, platform, attempts, external_post_id")
    .eq("status", "queued")
    .lte("scheduled_at", new Date().toISOString());
  // "Publish now" runs the publisher for one post only.
  if (opts.contentId) query = query.eq("content_id", opts.contentId);
  const { data: due } = await query.order("scheduled_at", { ascending: true }).limit(limit);
  const jobs = (due ?? []) as JobRow[];

  let published = 0;
  let failed = 0;
  for (const job of jobs) {
    // Claim it so two runs never publish the same job.
    const { data: claimed } = await admin
      .from("publish_jobs")
      .update({ status: "publishing", attempts: job.attempts + 1 })
      .eq("id", job.id)
      .eq("status", "queued")
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    try {
      const result = await publishOne(admin, job);
      // Where it went and when (the two columns arrive with migration 0029;
      // before it, the id alone is kept).
      const base = { status: "published", external_post_id: result.id, error: null };
      const { error: fuller } = await admin.from("publish_jobs").update({ ...base, post_url: result.url, published_at: new Date().toISOString() }).eq("id", job.id);
      if (fuller) await admin.from("publish_jobs").update(base).eq("id", job.id);
      const label = PLATFORM_LABEL[job.platform] ?? job.platform;
      await admin.from("notifications").insert({
        brand_id: job.brand_id,
        type: "publish",
        title: `Published to ${label}`,
        body: `Your post is live on ${label}.${result.url ? ` ${result.url.replace(/\s+/g, " ").trim()}` : ""}`,
        link: `/content/${job.content_id}`,
      });
      await markPostPublished(admin, job.content_id, job.brand_id);
      published++;
    } catch (error) {
      if (error instanceof WaitForVideo) {
        // Not a failure: it is looked at again shortly, and nobody is told.
        await admin.from("publish_jobs").update({ status: "queued", scheduled_at: new Date(Date.now() + VIDEO_WAIT_MS).toISOString(), error: error.message }).eq("id", job.id);
        continue;
      }
      const message = error instanceof Error ? error.message : "Publish failed";
      await admin.from("publish_jobs").update({ status: "failed", error: message.slice(0, 500) }).eq("id", job.id);
      await admin.from("notifications").insert({
        brand_id: job.brand_id,
        type: "publish",
        severity: "warning",
        title: `Could not publish to ${PLATFORM_LABEL[job.platform] ?? job.platform}`,
        body: message.slice(0, 300),
        link: `/content/${job.content_id}`,
      });
      failed++;
    }
  }
  return { attempted: jobs.length, published, failed };
}
