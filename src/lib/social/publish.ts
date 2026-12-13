import "server-only";
import { coverrCaptionLine } from "@/lib/media/stock";
import { seriesHashtag } from "@/lib/content/series";
import type { SupabaseClient } from "@supabase/supabase-js";
import { youtubeChapters, type ChapterScene } from "./chapters";
import { COLLAB_TODO_ACTION } from "./collab-todo";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAssetBytes, signedAssetUrl } from "@/lib/storage/fetch";
import { noteRead } from "@/lib/storage/read-budget";
import { isStorageCapError } from "@/lib/media/pictures";
import { srtFromScenes } from "@/lib/media/srt";
import { linkedinCommentary, parseTokens, PLATFORM_LABEL, postLink, slidesSentId, SLIDES_SENT, socialCaption, tokenExpired, youtubeSnippet, type SocialPlatform } from "./core";
import { markEnded } from "./health";
import { isEndedMessage, isMetaReconnectError, LINKEDIN_RECONNECT_MESSAGE, META_RECONNECT_MESSAGE } from "./health-core";
import { publishLinkedInImages, publishLinkedInVideo } from "./linkedin";
import { refreshIfNeeded } from "./oauth";
import { setYouTubeThumbnail, uploadYouTubeCaption, uploadYouTubeVideo, waitForYouTubeProcessing } from "./youtube";
import { instagramHost, instagramPermalink, inviteFacebookCollaborator, isInstagramContainerError, publishFacebookPhotos, publishFacebookVideo, publishInstagramImages, publishInstagramReel, publishInstagramStory, setFacebookThumbnail } from "./meta";
import { readInstagramStory } from "@/lib/content/default-channels-server";
import { collaboratorPlan, collaboratorsFor, withLine } from "./collaborators";
import { readCollaborators } from "./collaborators-server";
import { processingRetryError, processingRetryIn } from "./publish-retry-core";
import { coverOf } from "@/lib/media/system-media";
import { completeStoryParts, storyOf, STORY_WHOLE_SECONDS } from "@/lib/media/story-cuts";
import { removeStored } from "@/lib/storage";
import { hasSlides } from "@/lib/media/slides-queue";
import { partsFor } from "@/lib/content/default-channels";
import { dateInZone, parseSchedule } from "@/lib/content/posting-schedule";
import { parseIdentity, withBrandHashtags, withSignOff } from "@/lib/brand-kit/identity";
import { ownAccountWriter } from "./handles";
import type { HandleChannel } from "./handles-core";

type Admin = ReturnType<typeof createAdminClient>;

type JobRow = { id: string; brand_id: string; content_id: string; platform: SocialPlatform; attempts: number; external_post_id?: string | null; error?: string | null };

// A post whose video is still being made waits for it, so the video goes out
// with the post rather than being left behind. It is looked at again every
// quarter of an hour; after a few hours what is ready is published anyway.
const VIDEO_WAIT_MS = 15 * 60_000;
// Every file publishing reads from storage is counted (read-budget.ts), so
// previews and background work leave room for the posts that go out today.
// A finished video kept in two storage accounts (mirror.ts) is read from the
// account with more free downloads left; if that one turns out to be at its
// daily cap, the identical copy in the other account is used instead.
async function readUrl(admin: SupabaseClient, assetId: string, times = 1): Promise<string | null> {
  const { copiesByAllowance } = await import("@/lib/storage/mirror");
  const copies = await copiesByAllowance(admin, assetId).catch(() => [assetId]);
  let url: string | null = null;
  for (const [i, copy] of copies.entries()) {
    url = await signedAssetUrl(admin, copy);
    if (!url) continue;
    if (i < copies.length - 1 && (await urlCapped(url))) continue;
    await noteRead(copy, "publish", { times });
    return url;
  }
  return url;
}
async function readBytes(admin: SupabaseClient, assetId: string): Promise<Awaited<ReturnType<typeof fetchAssetBytes>>> {
  const { copiesByAllowance } = await import("@/lib/storage/mirror");
  const copies = await copiesByAllowance(admin, assetId).catch(() => [assetId]);
  for (const copy of copies) {
    const got = await fetchAssetBytes(admin, copy);
    if (got) {
      await noteRead(copy, "publish", { bytes: got.bytes.byteLength });
      return got;
    }
  }
  return null;
}
// Whether a storage link is refused because the account's daily download cap
// is reached (one byte is asked for).
async function urlCapped(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(15_000) });
    return res.status === 403 && isStorageCapError(await res.text());
  } catch {
    return false;
  }
}

const VIDEO_WAIT_TRIES = 24;
const VIDEO_BEING_MADE = ["voicing", "voiced", "rendering"];
export const WAITING_FOR_VIDEO = "Waiting for the video to finish; it goes out as soon as it is ready.";
class WaitForVideo extends Error {}
// A post whose approval was lifted (its words were changed) is not sent; its
// waiting channels are cancelled quietly, not reported as failures.
class NotApproved extends Error {}
// A channel that cannot take this post after all: left out, not failed.
class SkipChannel extends Error {}

// Publishes one post to one platform. Throws on failure with a readable
// message. A sign-in the service no longer accepts is recorded, so the owner
// is told once and the Channels page and the System check say so.
type Published = { id: string; url: string | null; note?: string };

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
    .select("id, title, caption, hashtags, status, format, video_asset_id, render_status, scene_plan, language, pillar_id, voice_seconds")
    .eq("id", job.content_id)
    .maybeSingle();
  if (!item) throw new Error("Post not found.");
  if (item.status !== "approved" && item.status !== "published") throw new NotApproved("The post's words changed after it was approved, so it waits for approval again. Approving it schedules it again.");
  // A carousel or image post goes to Instagram, Facebook and LinkedIn as its
  // slide images, and a carousel's own video goes beside it as a second post
  // (unless turned off in Settings). YouTube always takes the video. (The
  // slide column arrives with migration 0025; before it there are none.)
  let slideIds: string[] = [];
  if (hasSlides(item.format) && job.platform !== "youtube") {
    const { data: slideRow } = await admin.from("content_items").select("slide_asset_ids").eq("id", job.content_id).maybeSingle();
    slideIds = Array.isArray(slideRow?.slide_asset_ids) ? (slideRow.slide_asset_ids as string[]) : [];
  }
  // A carousel or image post goes out as its images only (never a video made
  // from its slides); YouTube, which takes videos only, is left out for it.
  const slidePost = hasSlides(item.format);
  if (slidePost && job.platform === "youtube") throw new SkipChannel("YouTube takes videos only; a carousel or image post goes out as images on the other channels.");
  let alsoVideo = false;
  // A video post with "Also make carousel slides": its carousel goes out
  // beside the video on the channels that take images (not YouTube).
  if (!hasSlides(item.format) && job.platform !== "youtube") {
    const { isVideoFormat } = await import("@/lib/media/extra-slides-core");
    if (isVideoFormat(item.format)) {
      const { readExtraSlides } = await import("@/lib/media/extra-slides");
      if ((await readExtraSlides(admin, [job.content_id])).get(job.content_id)?.on) {
        const { data: slideRow } = await admin.from("content_items").select("slide_asset_ids, slides_status").eq("id", job.content_id).maybeSingle();
        if (slideRow?.slides_status === "ready" && Array.isArray(slideRow.slide_asset_ids)) {
          slideIds = slideRow.slide_asset_ids as string[];
          alsoVideo = true;
        }
      }
    }
  }
  const videoReady = !slidePost && Boolean(item.video_asset_id);
  const videoComing = !slidePost && !videoReady && VIDEO_BEING_MADE.includes(String(item.render_status ?? ""));
  const parts = partsFor(job.platform, { hasVideo: videoReady || videoComing, slideCount: slideIds.length, asSlides: slideIds.length > 0, alsoVideo, wide: item.format === "long_video" });
  // A long video goes to Instagram and Facebook as its vertical teaser
  // (teaser.ts), made with the video, pointing to the full video on YouTube:
  // the long file itself is read from storage only once, by YouTube. Without
  // a teaser yet, the channel waits a while (the video worker makes missing
  // teasers), then is left out.
  let teaserId: string | null = null;
  if ((job.platform === "instagram" || job.platform === "facebook") && item.format === "long_video" && videoReady) {
    const { teaserOf } = await import("@/lib/media/teaser");
    const { data: t } = await admin.from("media_assets").select("id").eq("brand_id", job.brand_id).contains("tags", [teaserOf(job.content_id)]).order("created_at", { ascending: false }).limit(1);
    teaserId = (t?.[0] as { id?: string } | undefined)?.id ?? null;
    const where = PLATFORM_LABEL[job.platform as SocialPlatform] ?? job.platform;
    if (!teaserId) {
      if (job.attempts < VIDEO_WAIT_TRIES) throw new WaitForVideo(`Waiting for the teaser of this long video; it goes to ${where} as soon as it is made.`);
      throw new SkipChannel(`This long video has no teaser, so ${where} was left out; the full video went to YouTube.`);
    }
  }
  if (parts.video && !videoReady) {
    if (videoComing && job.attempts < VIDEO_WAIT_TRIES) throw new WaitForVideo(WAITING_FOR_VIDEO);
    parts.video = false; // waited long enough: what is ready goes out
  }
  // A new version is being made (the words or title were changed): the old
  // video is not sent; after a few hours of waiting, the current one goes.
  if (parts.video && videoReady && VIDEO_BEING_MADE.includes(String(item.render_status ?? "")) && job.attempts < VIDEO_WAIT_TRIES) {
    throw new WaitForVideo("Waiting for the new version of the video (the post was changed); it goes out as soon as it is ready.");
  }
  if (!parts.slides && !parts.video) {
    throw new Error(hasSlides(item.format) && job.platform !== "youtube" ? "The slide images are not ready yet. Create them on the post page, then publish." : "No assembled video to publish yet.");
  }

  const { data: conn } = await admin
    .from("social_connections")
    .select("id, external_id, enabled, account_name")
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
  const [{ data: kitRow }, { data: brandRow }] = await Promise.all([
    admin.from("brand_kits").select("identity, handle").eq("brand_id", job.brand_id).maybeSingle(),
    admin.from("brands").select("name").eq("id", job.brand_id).maybeSingle(),
  ]);
  const identity = parseIdentity((kitRow as { identity?: unknown } | null)?.identity);
  // The brand's own account, named as this channel has it (the Instagram
  // username, the YouTube handle, the Facebook Page's name), in the words and
  // in the sign-off: one caption is written for every channel.
  const ownAccount = await ownAccountWriter({
    platform: job.platform as HandleChannel,
    identity,
    kitHandle: ((kitRow as { handle?: string | null } | null)?.handle ?? null) || null,
    brandName: ((brandRow as { name?: string | null } | null)?.name ?? "").trim(),
    accountName: (conn.account_name as string | null) ?? null,
    accessToken,
    igUserId: job.platform === "instagram" ? account : null,
    igHost,
  });
  const words = ownAccount.fix(item.caption ?? "");
  const signed = withSignOff(words, { ...identity, signOff: ownAccount.fix(identity.signOff) });
  // A series episode also carries its series hashtag, first.
  const seriesTag = seriesHashtag(item.title ?? "");
  const hashtags = withBrandHashtags([...(seriesTag ? [seriesTag] : []), ...((item.hashtags ?? []) as string[]).filter((h) => h.replace(/^#/, "").toLowerCase() !== seriesTag?.toLowerCase())], identity);
  // Clips from Coverr's free tier must be credited: one line, only when used.
  const footageCredit = coverrCaptionLine(Array.isArray(item.scene_plan) ? (item.scene_plan as { credit?: unknown }[]).map((scene) => scene.credit) : []);
  const caption = socialCaption(withLine(signed, footageCredit), hashtags);

  // Collaborators who join posts in this pillar (set in Settings). A channel
  // that refuses them never stops the post; the owner is told.
  const collaborators = await postCollaborators(admin, job.brand_id, (item as { pillar_id?: string | null }).pillar_id ?? null, item as { id: string; title: string; caption?: string | null; hashtags?: string[] | null });
  const notes: string[] = [];
  if (ownAccount.note) notes.push(ownAccount.note);
  const withNotes = (published: Published): Published => {
    const all = [published.note, ...notes].filter(Boolean);
    return all.length > 0 ? { ...published, note: all.join(" ") } : published;
  };
  if (collaborators.instagramLeftOut.length > 0 && job.platform === "instagram") notes.push(`Instagram takes at most 3 collaborators, so ${collaborators.instagramLeftOut.map((u) => `@${u}`).join(", ")} ${collaborators.instagramLeftOut.length === 1 ? "was" : "were"} left out.`);
  // Instagram: tries with the collaborators, and once more without them if
  // Instagram refuses them before anything is posted.
  // `mention`: the collab was refused, so the accounts are @-mentioned in the
  // caption instead (they are notified and the post links to them).
  const toInstagram = async (send: (usernames: string[], mention?: boolean) => Promise<string>): Promise<string> => {
    if (collaborators.instagram.length === 0) return send([]);
    try {
      return await send(collaborators.instagram);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!isInstagramContainerError(message)) throw error;
      notes.push(`Instagram did not accept the collaborators (${message.replace(/^Instagram \w+ failed: /, "")}), so it was posted with them mentioned in the caption instead.`);
      return send([], true);
    }
  };

  // The video's cover (drawn with the video), sent as its thumbnail. A cover
  // a channel refuses never stops the post; the owner is told why.
  const coverId = parts.video ? await coverAssetOf(admin, job.brand_id, job.content_id) : null;
  const coverBytes = async () => (coverId ? await readBytes(admin, coverId) : null);

  // Instagram: each post is also shared to the Story (Settings → Channels).
  // A Story never stops the post: if Instagram refuses it, the owner is told.
  const storyOn = job.platform === "instagram" ? await readInstagramStory(admin, job.brand_id).catch(() => true) : false;
  const shareToStory = async (wanted: { videoUrl?: string | null; imageUrl?: string | null }, fallbackImage?: string | null) => {
    if (!storyOn || (!wanted.videoUrl && !wanted.imageUrl)) return;
    // Never at the expense of the run's time limit: a video Story needs time
    // to process, so with little time left the picture goes instead, and with
    // almost none the Story is left out (the post itself is already out).
    const left = runDeadline - Date.now();
    let media = wanted;
    if (media.videoUrl && left < 110_000) media = { imageUrl: fallbackImage ?? null };
    if (!media.videoUrl && !media.imageUrl) return;
    if (left < 35_000) {
      notes.push("The Instagram Story was left out this time: the publishing run was nearly out of time.");
      return;
    }
    try {
      await publishInstagramStory({ igUserId: externalId, token: accessToken, ...media, graph: igHost, timeoutMs: Math.min(90_000, left - 25_000) });
      notes.push(`Also shared to your Instagram Story (${media.videoUrl ? "the video" : "as a picture"}).`);
    } catch (error) {
      notes.push(`The Instagram Story was not shared: ${error instanceof Error ? error.message : "refused"}.`);
    }
  };

  if (job.platform === "youtube") {
    const video = await readBytes(admin, item.video_asset_id);
    if (!video) throw new Error("Could not read the video file.");
    // YouTube Collabs are added in YouTube Studio only, so the collaborator's
    // channel is named in the description, where its @handle links to it.
    // A long video's chapters go in its description, so YouTube shows them.
    const chapters = item.format === "long_video" ? youtubeChapters(Array.isArray(item.scene_plan) ? (item.scene_plan as ChapterScene[]) : []) : "";
    // A course episode links to its build-along page and the whole course.
    const { courseDescriptionLines } = await import("@/lib/content/course-companion");
    const courseLines = await courseDescriptionLines(admin, { id: item.id, title: item.title });
    const { snippet, status } = youtubeSnippet({ title: item.title, caption: withLine(withLine(withLine(withLine(words, courseLines), chapters), footageCredit), collaborators.youtubeLine), hashtags });
    // YouTube Collabs are added per video in YouTube Studio (no API); the
    // link opens this video's page there, so only the posts that have a
    // collaborator ever get one.
    const studioNote = (videoId: string) => (collaborators.youtubeLine ? `${collaborators.youtubeLine} is in the description. To show this video on their channel too, add them as a Collab for this video: https://studio.youtube.com/video/${videoId}/edit` : "");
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
    let note: string | undefined;
    const image = await coverBytes();
    if (image) {
      try {
        // A Short keeps its cover only when it is set after processing.
        await waitForYouTubeProcessing(tokens.accessToken, videoId, { timeoutMs: 60_000 });
        await setYouTubeThumbnail(tokens.accessToken, videoId, { bytes: image.bytes, mime: image.mime });
      } catch (error) {
        note = error instanceof Error ? error.message : "YouTube did not take the cover.";
      }
    }
    if (studioNote(videoId)) {
      notes.push(studioNote(videoId));
      // A to-do on Needs me: open the video in Studio, add the Collab, press Done.
      await admin.from("audit_logs").insert({ brand_id: job.brand_id, actor_type: "system", action: COLLAB_TODO_ACTION, entity_type: "content_item", entity_id: job.content_id, details: { videoId, title: item.title, who: collaborators.youtubeLine.replace(/^With\s+/i, ""), at: new Date().toISOString() } }).then(() => undefined, () => undefined);
    }
    return withNotes({ ...(await done(videoId)), note });
  }

  if (!conn.external_id) throw new Error(`The ${job.platform} connection is missing its account id; reconnect it.`);
  const externalId = conn.external_id as string;
  const commentary = linkedinCommentary(withLine(withLine(signed, footageCredit), collaborators.linkedinLine), hashtags);

  // The slide images as one post.
  const sendSlides = async (): Promise<Published> => {
    // LinkedIn takes the files themselves (from any storage), on the member's own profile.
    if (job.platform === "linkedin") {
      const images: { bytes: ArrayBuffer; mime: string; altText: string }[] = [];
      for (const [index, assetId] of slideIds.entries()) {
        const image = await readBytes(admin, assetId);
        if (!image) throw new Error(`Could not read slide image ${index + 1}.`);
        images.push({ bytes: image.bytes, mime: image.mime, altText: `${item.title} (${index + 1} of ${slideIds.length})` });
      }
      return done(await publishLinkedInImages({ token: accessToken, memberId: externalId, images, commentary }));
    }
    // Facebook and Instagram pull the files from public URLs.
    const urls: string[] = [];
    for (const assetId of slideIds) {
      const link = await readUrl(admin, assetId);
      if (!link) throw new Error("This platform needs the images on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
      urls.push(link);
    }
    return done(
      job.platform === "facebook"
        ? await publishFacebookPhotos({ pageId: externalId, pageToken: accessToken, imageUrls: urls, caption })
        : await (async () => {
            const id = await toInstagram((usernames, mention) => publishInstagramImages({ igUserId: externalId, token: accessToken, imageUrls: urls, caption: mention ? withLine(caption, collaborators.instagramMention) : caption, graph: igHost, collaborators: usernames }));
            // The Story shows the carousel's first slide (only when no video goes out too).
            if (!parts.video) await shareToStory({ imageUrl: urls[0] });
            return id;
          })(),
    );
  };

  // The video as one post.
  const sendVideo = async (): Promise<Published> => {
    if (job.platform === "linkedin") {
      const video = await readBytes(admin, item.video_asset_id);
      if (!video) throw new Error("Could not read the video file.");
      const image = await coverBytes();
      return done(await publishLinkedInVideo({ token: accessToken, memberId: externalId, bytes: video.bytes, thumbnail: image?.bytes ?? null, title: item.title ?? "", commentary }));
    }
    // Facebook / Instagram pull the file from a public URL (Instagram takes a
    // long video's vertical teaser).
    // Instagram reads the file twice (the Reel, then the Story).
    const url = await readUrl(admin, teaserId ?? item.video_asset_id, job.platform === "instagram" ? 2 : 1);
    if (!url) throw new Error("This platform needs the video on Supabase or S3-compatible storage (a public URL); Drive/Box are not supported here.");
    if (job.platform === "facebook") {
      // A long video's teaser links to the full video on YouTube (a link in a
      // Facebook post can be clicked). It waits a little for the YouTube
      // video to be up, so the link can be given.
      let fbCaption = caption;
      if (teaserId) {
        const { data: yt } = await admin.from("publish_jobs").select("status, post_url").eq("content_id", job.content_id).eq("platform", "youtube").limit(1);
        const ytJob = (yt?.[0] as { status?: string; post_url?: string | null } | undefined) ?? null;
        const ytUrl = ytJob?.status === "published" ? (ytJob.post_url ?? "").split(/\s+/)[0] : "";
        if (!ytUrl && ytJob && (ytJob.status === "queued" || ytJob.status === "publishing") && job.attempts < VIDEO_WAIT_TRIES) {
          throw new WaitForVideo("Waiting for the full video to be up on YouTube, so this teaser can link to it.");
        }
        fbCaption = withLine(caption, ytUrl ? `▶ Watch the full video on YouTube: ${ytUrl}` : "▶ The full video is on our YouTube channel.");
      }
      const videoId = await publishFacebookVideo({ pageId: externalId, pageToken: accessToken, videoUrl: url, caption: fbCaption });
      // Each collaborator Page is invited to share the video; it accepts on its own Page.
      for (const pageId of collaborators.facebookPages) {
        try {
          await inviteFacebookCollaborator({ videoId, pageToken: accessToken, targetPageId: pageId });
          notes.push(`Facebook Page ${pageId} was invited as a collaborator; it shows the video once they accept.`);
        } catch (error) {
          notes.push(`Facebook did not invite Page ${pageId} as a collaborator: ${error instanceof Error ? error.message : "refused"}.`);
        }
      }
      let note: string | undefined;
      // The cover is landscape (the long video's); the teaser keeps its own first frame.
      const image = teaserId ? null : await coverBytes();
      if (image) {
        try {
          await setFacebookThumbnail({ videoId, pageToken: accessToken, bytes: image.bytes, mime: image.mime });
        } catch (error) {
          note = error instanceof Error ? error.message : "Facebook did not take the cover.";
        }
      }
      return { ...(await done(videoId)), note };
    }
    // A long video's teaser: its caption points to the full video, it keeps
    // its own first frame as the cover (the video's cover is landscape), and
    // it goes whole to the Story (it is under a minute).
    if (teaserId) {
      const { data: yt } = await admin.from("publish_jobs").select("post_url").eq("content_id", job.content_id).eq("platform", "youtube").eq("status", "published").limit(1);
      const ytUrl = (yt?.[0] as { post_url?: string | null } | undefined)?.post_url ?? "";
      const teaserCaption = withLine(caption, `▶ Full video on YouTube: link in bio${ytUrl ? ` (${ytUrl.split(/\s+/)[0]})` : ""}.`);
      const teaserReel = await toInstagram((usernames, mention) => publishInstagramReel({ igUserId: externalId, token: accessToken, videoUrl: url, caption: mention ? withLine(teaserCaption, collaborators.instagramMention) : teaserCaption, graph: igHost, coverUrl: null, collaborators: usernames }));
      await shareToStory({ videoUrl: url }, null);
      return done(teaserReel);
    }
    // Instagram fetches the cover from its address, like the video.
    const coverUrl = coverId ? await readUrl(admin, coverId) : null;
    const reelId = await toInstagram((usernames, mention) => publishInstagramReel({ igUserId: externalId, token: accessToken, videoUrl: url, caption: mention ? withLine(caption, collaborators.instagramMention) : caption, graph: igHost, coverUrl, collaborators: usernames }));
    // The Story: the video itself when Instagram takes it as a Story (60
    // seconds or less). A longer video goes in parts (cut by the video
    // worker at scene boundaries), posted in order by the next publishing
    // run; without its parts, the cover.
    const seconds = Number((item as { voice_seconds?: number | null }).voice_seconds ?? 0);
    if (seconds > 0 && seconds <= STORY_WHOLE_SECONDS) {
      await shareToStory({ videoUrl: url }, coverUrl);
    } else if (storyOn && (await storyPartsOf(admin, job.brand_id, job.content_id)).length >= 2) {
      await admin.from("audit_logs").insert({ brand_id: job.brand_id, actor_type: "system", action: STORY_PENDING_ACTION, entity_type: "content_item", entity_id: job.content_id, details: { reel: reelId } });
      notes.push("Your Instagram Story gets the whole video in parts (a Story takes at most 60 seconds), within the next 10 minutes.");
    } else {
      await shareToStory({ imageUrl: coverUrl }, coverUrl);
    }
    return done(reelId);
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
    return withNotes({ note: second.note, id: `${first.id} ${second.id}`, url: [first.url ?? "", second.url ?? ""].join("\n").trim() ? `${first.url ?? ""}\n${second.url ?? ""}` : null });
  }
  if (parts.slides && job.platform === "facebook" && collaborators.facebookPages.length > 0) notes.push("Facebook adds collaborators to videos only, so this photo post went out without them.");
  return withNotes(await (parts.slides ? sendSlides() : sendVideo()));
}

// What each channel gets from the collaborators of a post in this pillar.
async function postCollaborators(admin: Admin, brandId: string, pillarId: string | null, post?: { id: string; title: string; caption?: string | null; hashtags?: string[] | null }) {
  const list = await readCollaborators(admin, brandId);
  if (list.length === 0) return collaboratorPlan([]);
  // A post with no pillar gets one from its own words first (and keeps it),
  // so the collaborators of that pillar join it.
  if (!pillarId && post) {
    const { data: pillars } = await admin.from("content_pillars").select("id, name, parent_id").eq("brand_id", brandId);
    const { guessPillar } = await import("@/lib/content/pillar-guess");
    pillarId = guessPillar(post, (pillars ?? []) as { id: string; name: string; parent_id: string | null }[]);
    if (pillarId) await admin.from("content_items").update({ pillar_id: pillarId }).eq("id", post.id).is("pillar_id", null);
  }
  let parentId: string | null = null;
  if (pillarId) {
    const { data } = await admin.from("content_pillars").select("parent_id").eq("id", pillarId).maybeSingle();
    parentId = ((data as { parent_id?: string | null } | null)?.parent_id as string | null) ?? null;
  }
  return collaboratorPlan(collaboratorsFor(list, pillarId, parentId));
}

// The newest cover drawn for a post's video, if any.
async function coverAssetOf(admin: Admin, brandId: string, contentId: string): Promise<string | null> {
  const { data } = await admin.from("media_assets").select("id").eq("brand_id", brandId).contains("tags", [coverOf(contentId)]).order("created_at", { ascending: false }).limit(1);
  return (data?.[0]?.id as string | undefined) ?? null;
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
  await admin.from("content_items").update({ status: "published", proposed_date: dateInZone(new Date(), await brandZone(admin, brandId)) }).eq("id", contentId).eq("status", "approved");
  // Out on every channel: the second copies in the other storage account
  // (mirror.ts) are no longer needed; the main copy stays until the archive.
  try {
    const { dropMirrorsOfPost } = await import("@/lib/storage/mirror");
    await dropMirrorsOfPost(admin as unknown as SupabaseClient, brandId, contentId);
  } catch (error) {
    console.error(`second copies of ${contentId}: ${error instanceof Error ? error.message : "could not be removed"}`);
  }
}

// The audience's time zone for a brand (its posting schedule's, else its own).
async function brandZone(admin: Admin, brandId: string): Promise<string> {
  const { data: brand } = await admin.from("brands").select("timezone, posting_schedule").eq("id", brandId).maybeSingle();
  const row = brand as { timezone?: string | null; posting_schedule?: unknown } | null;
  return parseSchedule(row?.posting_schedule ?? null, row?.timezone ?? "Asia/Kolkata").timezone;
}

// A post without a date takes the day it first went out on any channel, so
// it shows on the calendar and in the month's list on that day, even when
// its other channels were cancelled.
async function dateIfUndated(admin: Admin, contentId: string, brandId: string, at: Date, problems?: string[]): Promise<boolean> {
  const day = dateInZone(at, await brandZone(admin, brandId));
  const { data, error } = await admin.from("content_items").update({ proposed_date: day }).eq("id", contentId).is("proposed_date", null).select("id");
  if (error) problems?.push(`${contentId}: ${error.message} (${day})`);
  return !error && (data ?? []).length > 0;
}

// Posts that went out before they were dated this way have no date and sit
// under "Without a date". Each is given the day it first went out. Cheap and
// idempotent; runs with the publisher and from the System check.
export async function datePublishedPosts(admin: Admin = createAdminClient(), problems: string[] = []): Promise<number> {
  const full = await admin.from("publish_jobs").select("content_id, brand_id, published_at, updated_at, content_items!inner(proposed_date)").eq("status", "published").is("content_items.proposed_date", null).limit(100);
  if (full.error) problems.push(`channel records: ${full.error.message}`);
  const rows = (full.error ? [] : (full.data ?? [])) as { content_id: string; brand_id: string; published_at?: string | null; updated_at?: string | null }[];
  const first = new Map<string, { brand: string; at: string }>();
  for (const row of rows) {
    const at = row.published_at ?? row.updated_at;
    if (!at) continue;
    const seen = first.get(row.content_id);
    if (!seen || at < seen.at) first.set(row.content_id, { brand: row.brand_id, at });
  }
  // Posts marked published by hand have no channel record; they take the day they were marked.
  const { data: byHand, error: byHandError } = await admin.from("content_items").select("id, brand_id, updated_at").eq("status", "published").is("proposed_date", null).limit(50);
  if (byHandError) problems.push(`published posts: ${byHandError.message}`);
  for (const post of (byHand ?? []) as { id: string; brand_id: string; updated_at: string }[]) if (!first.has(post.id)) first.set(post.id, { brand: post.brand_id, at: post.updated_at });
  let dated = 0;
  for (const [contentId, { brand, at }] of first) if (await dateIfUndated(admin, contentId, brand, new Date(at), problems)) dated++;
  return dated;
}

// A run that was cut off (a server time limit, a restart) leaves its job
// marked "publishing" for good, and the post page shows it as going out.
// After a while such a job is marked failed instead. It is not simply sent
// again: the channel may have taken the post before the run stopped, so the
// owner checks the channel first and publishes again from the post's page
// (a carousel already out is not sent twice).
export const INTERRUPTED_AFTER_MS = 20 * 60_000;
export const INTERRUPTED_MESSAGE = "Publishing was interrupted before this channel confirmed it. Check the channel: if the post is not there, publish it again from this page (channels that already have it are not sent it twice).";
// When the current publishing run must be finished by (the route stops at
// 300 seconds); optional extras such as a Story only use the time left.
let runDeadline = Date.now() + 270_000;

async function releaseInterrupted(admin: Admin): Promise<void> {
  const before = new Date(Date.now() - INTERRUPTED_AFTER_MS).toISOString();
  await admin.from("publish_jobs").update({ status: "failed", error: INTERRUPTED_MESSAGE }).eq("status", "publishing").lt("updated_at", before);
}

// The storage's daily download allowance (Backblaze B2's free plan: 1 GB a
// day) is used up: Instagram and Facebook cannot fetch the video, and YouTube
// cannot be sent it. The post waits until the allowance renews (midnight UTC)
// instead of failing. One one-byte read tells.
export const STORAGE_WAIT_NOTE = "Waiting for storage: today's download allowance of your file storage (Backblaze B2) is used up, so the channels cannot fetch the video. It is tried again every hour and goes out by itself once downloads work again (at the latest when the allowance renews at midnight UTC, 5:30 am in India).";
async function storageCapped(admin: SupabaseClient, contentId: string): Promise<boolean> {
  const { data: item } = await admin.from("content_items").select("video_asset_id, slide_asset_ids").eq("id", contentId).maybeSingle();
  const id = (item?.video_asset_id as string | null) ?? ((item?.slide_asset_ids as string[] | null) ?? [])[0] ?? null;
  if (!id) return false;
  // Waiting for the storage only when every copy of the file is capped.
  const { copiesOf } = await import("@/lib/storage/mirror");
  const copies = await copiesOf(admin, id).catch(() => [id]);
  for (const copy of copies) {
    const url = await signedAssetUrl(admin, copy).catch(() => null);
    if (!url || !(await urlCapped(url))) return false;
  }
  return true;
}
// Looked at again within the hour (so raising the cap releases it soon), and
// at the latest just after the allowance renews.
const nextRenewal = (now = new Date()) => {
  const renewal = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 10);
  return new Date(Math.min(renewal, now.getTime() + 60 * 60_000)).toISOString();
};

// Drains due publish jobs. Each job is claimed, attempted, and marked
// published or failed. Called on a schedule by /api/cron/publish.
export async function processPublishQueue(limit = 3, opts: { contentId?: string } = {}): Promise<{ attempted: number; published: number; failed: number }> {
  const admin = createAdminClient();
  runDeadline = Date.now() + 270_000;
  await releaseInterrupted(admin);
  let query = admin
    .from("publish_jobs")
    .select("id, brand_id, content_id, platform, attempts, external_post_id, error")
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

    if (await storageCapped(admin, job.content_id)) {
      // Not an attempt: it goes out when the allowance renews.
      await admin.from("publish_jobs").update({ status: "queued", attempts: job.attempts, scheduled_at: nextRenewal(), error: STORAGE_WAIT_NOTE }).eq("id", job.id);
      continue;
    }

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
        body: `Your post is live on ${label}.${result.url ? ` ${result.url.replace(/\s+/g, " ").trim()}` : ""}${result.note ? ` Note: ${result.note}` : ""}`,
        link: `/content/${job.content_id}`,
      });
      await dateIfUndated(admin, job.content_id, job.brand_id, new Date());
      await markPostPublished(admin, job.content_id, job.brand_id);
      published++;
    } catch (error) {
      if (error instanceof NotApproved || error instanceof SkipChannel) {
        await admin.from("publish_jobs").update({ status: "canceled", error: error.message }).eq("id", job.id);
        continue;
      }
      if (error instanceof WaitForVideo) {
        // Not a failure: it is looked at again shortly, and nobody is told.
        await admin.from("publish_jobs").update({ status: "queued", scheduled_at: new Date(Date.now() + VIDEO_WAIT_MS).toISOString(), error: error.message }).eq("id", job.id);
        continue;
      }
      const message = error instanceof Error ? error.message : "Publish failed";
      // Instagram failed to process a file it may well take on another try:
      // once more in 15 minutes before it counts (publish-retry-core.ts).
      const retryIn = processingRetryIn(job.platform, message, job.error);
      if (retryIn !== null) {
        await admin.from("publish_jobs").update({ status: "queued", scheduled_at: new Date(Date.now() + retryIn).toISOString(), error: processingRetryError(message) }).eq("id", job.id);
        console.log(`${PLATFORM_LABEL[job.platform] ?? job.platform}: ${processingRetryError(message).slice(0, 200)}`);
        continue;
      }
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
  // Story parts waiting since an earlier run (a Reel longer than a Story).
  try {
    await processPendingStories(admin);
  } catch (error) {
    console.error(`instagram story parts: ${error instanceof Error ? error.message : "failed"}`);
  }
  return { attempted: jobs.length, published, failed };
}

// ------------------------------------------------------------------ Story parts
// A Reel longer than a Story takes (60 seconds) is shared to the Story in
// parts, one after another, as Instagram's own app does. The parts are cut by
// the video worker; the publishing run after the Reel posts them, all in
// order, when it has the time (or the next one does), then removes their files.
export const STORY_PENDING_ACTION = "social.instagram_story_pending";
export const STORY_DONE_ACTION = "social.instagram_story_done";
const STORY_PART_MS = 75_000;

type StoredPart = { id: string; tags: string[] | null; storage_path: string | null; storage_target_id: string | null; external_id: string | null };
async function storyPartsOf(admin: SupabaseClient, brandId: string, contentId: string): Promise<StoredPart[]> {
  const { data } = await admin.from("media_assets").select("id, tags, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [storyOf(contentId)]);
  return completeStoryParts((data ?? []) as StoredPart[]);
}

async function instagramAccount(admin: SupabaseClient, brandId: string): Promise<{ igUserId: string; token: string; host: string } | null> {
  const { data: conn } = await admin.from("social_connections").select("id, external_id, enabled").eq("brand_id", brandId).eq("platform", "instagram").maybeSingle();
  if (!conn || !conn.enabled || !conn.external_id) return null;
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  let tokens = parseTokens((secret as string) ?? null);
  if (!tokens) return null;
  const refreshed = await refreshIfNeeded("instagram", tokens);
  if (refreshed.accessToken !== tokens.accessToken) {
    await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(refreshed) });
    tokens = refreshed;
  }
  return { igUserId: conn.external_id as string, token: tokens.accessToken, host: instagramHost(tokens.login) };
}

async function processPendingStories(admin: SupabaseClient): Promise<void> {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data: pending } = await admin.from("audit_logs").select("brand_id, entity_id, created_at").eq("action", STORY_PENDING_ACTION).gte("created_at", since).order("created_at", { ascending: true }).limit(10);
  for (const p of (pending ?? []) as { brand_id: string; entity_id: string; created_at: string }[]) {
    // Taken by this run or an earlier one already.
    const { data: taken } = await admin.from("audit_logs").select("id").eq("action", STORY_DONE_ACTION).eq("entity_id", p.entity_id).gte("created_at", p.created_at).limit(1);
    if ((taken ?? []).length > 0) continue;
    const parts = await storyPartsOf(admin, p.brand_id, p.entity_id);
    const record = (details: Record<string, unknown>) => admin.from("audit_logs").insert({ brand_id: p.brand_id, actor_type: "system", action: STORY_DONE_ACTION, entity_type: "content_item", entity_id: p.entity_id, details });
    if (parts.length < 2) {
      await record({ ok: false, error: "the Story parts were not found" });
      continue;
    }
    // All parts in one run, or none yet: the next run (in 10 minutes) tries.
    if (runDeadline - Date.now() < parts.length * STORY_PART_MS + 20_000) return;
    const storyOn = await readInstagramStory(admin, p.brand_id).catch(() => true);
    const account = storyOn ? await instagramAccount(admin, p.brand_id) : null;
    if (!account) {
      await record({ ok: false, error: storyOn ? "Instagram is not connected" : "Stories are turned off" });
      continue;
    }
    // Claimed before posting, so no other run posts the same parts.
    await record({ state: "posting", of: parts.length });
    let posted = 0;
    let error = "";
    for (const part of parts) {
      const left = runDeadline - Date.now();
      if (left < 40_000) {
        error = "the publishing run ran out of time";
        break;
      }
      const url = await readUrl(admin, part.id);
      if (!url) {
        error = "a part's file could not be read";
        break;
      }
      try {
        await publishInstagramStory({ igUserId: account.igUserId, token: account.token, videoUrl: url, graph: account.host, timeoutMs: Math.min(90_000, left - 20_000) });
        posted++;
      } catch (e) {
        error = e instanceof Error ? e.message : "refused";
        break;
      }
    }
    await record({ ok: posted === parts.length, posted, of: parts.length, ...(error ? { error: error.slice(0, 300) } : {}) });
    await admin.from("notifications").insert({
      brand_id: p.brand_id,
      type: "publish",
      ...(posted === parts.length ? {} : { severity: "warning" }),
      title: posted === parts.length ? "Shared to your Instagram Story" : "Instagram Story not complete",
      body: posted === parts.length ? `The whole video went to your Story in ${parts.length} parts.` : `${posted} of ${parts.length} parts of the video went to your Story: ${error}.`,
      link: `/content/${p.entity_id}`,
    });
    // The parts have done their job: their files go.
    for (const part of parts) {
      try {
        await removeStored(admin, p.brand_id, part);
      } catch {
        // A file that cannot be removed is left; the record still goes.
      }
    }
    await admin.from("media_assets").delete().in("id", parts.map((x) => x.id));
  }
}
