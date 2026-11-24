import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAssetBytes, signedAssetUrl } from "@/lib/storage/fetch";
import { srtFromScenes } from "@/lib/media/srt";
import { parseTokens, socialCaption, youtubeSnippet, type SocialPlatform } from "./core";
import { markEnded } from "./health";
import { RECONNECT_MESSAGE } from "./health-core";
import { refreshIfNeeded } from "./oauth";
import { uploadYouTubeCaption, uploadYouTubeVideo } from "./youtube";
import { publishFacebookPhotos, publishFacebookVideo, publishInstagramImages, publishInstagramReel } from "./meta";
import { hasSlides } from "@/lib/media/slides-queue";
import { parseIdentity, withBrandHashtags, withSignOff } from "@/lib/brand-kit/identity";

type Admin = ReturnType<typeof createAdminClient>;

type JobRow = { id: string; brand_id: string; content_id: string; platform: SocialPlatform; attempts: number };

// Publishes one post to one platform. Throws on failure with a readable message.
async function publishOne(admin: Admin, job: JobRow): Promise<string> {
  const { data: item } = await admin
    .from("content_items")
    .select("id, title, caption, hashtags, status, format, video_asset_id, scene_plan, language")
    .eq("id", job.content_id)
    .maybeSingle();
  if (!item) throw new Error("Post not found.");
  if (item.status !== "approved" && item.status !== "published") throw new Error("Only approved posts are published.");
  // A carousel or image post goes to Instagram and Facebook as its slide
  // images; everything else, and YouTube always, as the video. (The slide
  // column arrives with migration 0025; before it there are simply none.)
  let slideIds: string[] = [];
  if (hasSlides(item.format) && (job.platform === "instagram" || job.platform === "facebook")) {
    const { data: slideRow } = await admin.from("content_items").select("slide_asset_ids").eq("id", job.content_id).maybeSingle();
    slideIds = Array.isArray(slideRow?.slide_asset_ids) ? (slideRow.slide_asset_ids as string[]) : [];
  }
  const asSlides = slideIds.length > 0;
  if (!asSlides && !item.video_asset_id) {
    throw new Error(hasSlides(item.format) && job.platform !== "youtube" ? "The slide images are not ready yet. Create them on the post page, then publish." : "No assembled video to publish yet.");
  }

  const { data: conn } = await admin
    .from("social_connections")
    .select("id, external_id, enabled")
    .eq("brand_id", job.brand_id)
    .eq("platform", job.platform)
    .maybeSingle();
  if (!conn || !conn.enabled) throw new Error(`No connected ${job.platform} account.`);

  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  let tokens = parseTokens((secret as string) ?? null);
  if (!tokens) throw new Error(`The ${job.platform} connection needs to be reconnected.`);
  // Refresh (YouTube) and persist if it changed.
  let refreshed;
  try {
    refreshed = await refreshIfNeeded(job.platform, tokens);
  } catch (error) {
    // Google no longer accepts the sign-in: note it, so the owner is told once
    // and the Channels page and the System check say so.
    if (error instanceof Error && error.message === RECONNECT_MESSAGE) await markEnded(admin, { id: conn.id as string, brand_id: job.brand_id });
    throw error;
  }
  if (refreshed.accessToken !== tokens.accessToken) {
    await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(refreshed) });
    tokens = refreshed;
  }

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
      const scenes = Array.isArray(item.scene_plan) ? (item.scene_plan as { caption: string; seconds: number }[]) : [];
      const srt = srtFromScenes(scenes);
      if (srt) {
        const hindi = /hindi|[ऀ-ॿ]/i.test(item.language ?? "");
        await uploadYouTubeCaption(tokens.accessToken, { videoId, language: hindi ? "hi" : "en", name: hindi ? "Hindi" : "English", srt });
      }
    } catch (error) {
      console.error(`youtube caption upload: ${error instanceof Error ? error.message : "failed"}`);
    }
    return videoId;
  }

  if (!conn.external_id) throw new Error(`The ${job.platform} connection is missing its account id; reconnect it.`);

  if (asSlides) {
    const urls: string[] = [];
    for (const assetId of slideIds) {
      const link = await signedAssetUrl(admin, assetId);
      if (!link) throw new Error("This platform needs the images on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
      urls.push(link);
    }
    return job.platform === "facebook"
      ? publishFacebookPhotos({ pageId: conn.external_id, pageToken: tokens.accessToken, imageUrls: urls, caption })
      : publishInstagramImages({ igUserId: conn.external_id, token: tokens.accessToken, imageUrls: urls, caption });
  }

  // Facebook / Instagram pull the file from a public URL.
  const url = await signedAssetUrl(admin, item.video_asset_id);
  if (!url) throw new Error("This platform needs the video on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
  if (!conn.external_id) throw new Error(`The ${job.platform} connection is missing its account id; reconnect it.`);

  if (job.platform === "facebook") {
    return publishFacebookVideo({ pageId: conn.external_id, pageToken: tokens.accessToken, videoUrl: url, caption });
  }
  return publishInstagramReel({ igUserId: conn.external_id, token: tokens.accessToken, videoUrl: url, caption });
}

// Drains due publish jobs. Each job is claimed, attempted, and marked
// published or failed. Called on a schedule by /api/cron/publish.
export async function processPublishQueue(limit = 3): Promise<{ attempted: number; published: number; failed: number }> {
  const admin = createAdminClient();
  const { data: due } = await admin
    .from("publish_jobs")
    .select("id, brand_id, content_id, platform, attempts")
    .eq("status", "queued")
    .lte("scheduled_at", new Date().toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(limit);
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
      const externalId = await publishOne(admin, job);
      await admin.from("publish_jobs").update({ status: "published", external_post_id: externalId, error: null }).eq("id", job.id);
      await admin.from("notifications").insert({
        brand_id: job.brand_id,
        type: "publish",
        title: `Published to ${job.platform}`,
        body: `Your post is live on ${job.platform}.`,
        link: `/content/${job.content_id}`,
      });
      published++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Publish failed";
      await admin.from("publish_jobs").update({ status: "failed", error: message.slice(0, 500) }).eq("id", job.id);
      await admin.from("notifications").insert({
        brand_id: job.brand_id,
        type: "publish",
        severity: "warning",
        title: `Could not publish to ${job.platform}`,
        body: message.slice(0, 300),
        link: `/content/${job.content_id}`,
      });
      failed++;
    }
  }
  return { attempted: jobs.length, published, failed };
}
