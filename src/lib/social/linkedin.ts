import "server-only";
import { LINKEDIN_RECONNECT_MESSAGE, isLinkedInReconnectError } from "./health-core";

// Posting to the signed-in member's own LinkedIn profile, with the
// self-serve "Share on LinkedIn" permission (w_member_social). Videos go
// through the Videos API (initialise, upload the parts, finalise), images
// through the Images API, and the post itself through the Posts API.
// LinkedIn Company Pages need its Community Management API, which LinkedIn
// opens only to registered organisations, so they are not offered.

// The API version LinkedIn is asked for (YYYYMM). Each version is supported
// for at least a year; set LINKEDIN_API_VERSION to move to a newer one.
export const LINKEDIN_VERSION = process.env.LINKEDIN_API_VERSION || "202611";
const REST = "https://api.linkedin.com/rest";
// LinkedIn accepts 2 to 20 images in one multi-image post.
export const LINKEDIN_IMAGES_MAX = 20;

type Fetch = typeof fetch;

function headers(token: string, json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Linkedin-Version": LINKEDIN_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

// LinkedIn's own words for a failure, or the HTTP status. A token LinkedIn no
// longer accepts is reported in words the owner can act on.
async function failure(res: Response, what: string): Promise<Error> {
  const text = await res.text().catch(() => "");
  if (isLinkedInReconnectError(res.status, text)) return new Error(LINKEDIN_RECONNECT_MESSAGE);
  let detail = `HTTP ${res.status}`;
  try {
    const data = JSON.parse(text) as { message?: string };
    if (data.message) detail = data.message;
  } catch {
    if (text.trim()) detail = text.trim().slice(0, 200);
  }
  return new Error(`LinkedIn ${what} failed: ${detail}`);
}

async function postJson<T>(f: Fetch, url: string, token: string, body: unknown, what: string): Promise<{ data: T; res: Response }> {
  const res = await f(url, { method: "POST", headers: headers(token), body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res, what);
  const text = await res.text();
  return { data: (text ? JSON.parse(text) : {}) as T, res };
}

export const personUrn = (memberId: string): string => (memberId.startsWith("urn:li:person:") ? memberId : `urn:li:person:${memberId}`);

type UploadInstruction = { uploadUrl: string; firstByte: number; lastByte: number };
type VideoInit = { value?: { video?: string; uploadToken?: string; uploadInstructions?: UploadInstruction[]; thumbnailUploadUrl?: string } };

// Uploads a video the member owns and returns its URN (urn:li:video:...).
export async function uploadLinkedInVideo(opts: { token: string; owner: string; bytes: ArrayBuffer; thumbnail?: ArrayBuffer | null; pollMs?: number; timeoutMs?: number; fetchImpl?: Fetch }): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const size = opts.bytes.byteLength;
  const withThumbnail = Boolean(opts.thumbnail && opts.thumbnail.byteLength > 0);
  const { data } = await postJson<VideoInit>(f, `${REST}/videos?action=initializeUpload`, opts.token, { initializeUploadRequest: { owner: opts.owner, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: withThumbnail } }, "video upload start");
  const video = data.value?.video;
  const instructions = data.value?.uploadInstructions ?? [];
  if (!video || instructions.length === 0) throw new Error("LinkedIn video upload start failed: no upload address was returned.");

  // Each part goes to its own address, in the byte ranges LinkedIn gave.
  const parts: string[] = [];
  for (const [index, part] of instructions.entries()) {
    const chunk = opts.bytes.slice(part.firstByte, Math.min(size, part.lastByte + 1));
    const res = await f(part.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${opts.token}`, "Content-Type": "application/octet-stream" }, body: chunk });
    if (!res.ok) throw await failure(res, `video upload (part ${index + 1} of ${instructions.length})`);
    const etag = (res.headers.get("etag") ?? "").replace(/^W\//, "").replace(/"/g, "");
    if (!etag) throw new Error(`LinkedIn video upload (part ${index + 1}) returned no part id.`);
    parts.push(etag);
  }

  // The cover goes up before the upload is finished, as LinkedIn's steps
  // order it. A cover LinkedIn refuses leaves its own still in place.
  const thumbnailUrl = data.value?.thumbnailUploadUrl;
  if (withThumbnail && thumbnailUrl) {
    try {
      const res = await f(thumbnailUrl, { method: "PUT", headers: { Authorization: `Bearer ${opts.token}`, "media-type-family": "STILLIMAGE", "Content-Type": "application/octet-stream" }, body: opts.thumbnail as ArrayBuffer });
      if (!res.ok) console.error(`linkedin thumbnail: HTTP ${res.status}`);
    } catch (error) {
      console.error(`linkedin thumbnail: ${error instanceof Error ? error.message : "failed"}`);
    }
  }

  await postJson(f, `${REST}/videos?action=finalizeUpload`, opts.token, { finalizeUploadRequest: { video, uploadToken: data.value?.uploadToken ?? "", uploadedPartIds: parts } }, "video upload finish");

  // LinkedIn processes the video before it can be shown. Wait for it, so the
  // post never goes out without its video. If the status cannot be read, the
  // post is made anyway and LinkedIn shows the video once it is ready.
  const interval = opts.pollMs ?? 5000;
  const deadline = Date.now() + (opts.timeoutMs ?? 150_000);
  for (;;) {
    const res = await f(`${REST}/videos/${encodeURIComponent(video)}`, { headers: headers(opts.token, false) });
    if (!res.ok) {
      if (res.status === 401) throw await failure(res, "video status");
      break;
    }
    const status = ((await res.json()) as { status?: string }).status;
    if (status === "AVAILABLE") break;
    if (status === "PROCESSING_FAILED") throw new Error("LinkedIn could not process the video. Check that it is an MP4 file, then publish again.");
    if (Date.now() > deadline) throw new Error("LinkedIn is still processing the video. Publish again in a few minutes; the upload is not lost on your side.");
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return video;
}

// Uploads one image the member owns and returns its URN (urn:li:image:...).
export async function uploadLinkedInImage(opts: { token: string; owner: string; bytes: ArrayBuffer; mime?: string; fetchImpl?: Fetch }): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const { data } = await postJson<{ value?: { uploadUrl?: string; image?: string } }>(f, `${REST}/images?action=initializeUpload`, opts.token, { initializeUploadRequest: { owner: opts.owner } }, "image upload start");
  const uploadUrl = data.value?.uploadUrl;
  const image = data.value?.image;
  if (!uploadUrl || !image) throw new Error("LinkedIn image upload start failed: no upload address was returned.");
  const res = await f(uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${opts.token}`, "Content-Type": opts.mime ?? "application/octet-stream" }, body: opts.bytes });
  if (!res.ok) throw await failure(res, "image upload");
  return image;
}

type PostContent = { media: { id: string; title?: string; altText?: string } } | { multiImage: { images: { id: string; altText?: string }[] } };

// Creates a public post on the member's profile and returns its id.
export async function createLinkedInPost(opts: { token: string; author: string; commentary: string; content: PostContent; fetchImpl?: Fetch }): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const { res } = await postJson(
    f,
    `${REST}/posts`,
    opts.token,
    {
      author: opts.author,
      commentary: opts.commentary,
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content: opts.content,
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    },
    "post",
  );
  const id = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id");
  if (!id) throw new Error("LinkedIn accepted the post but returned no id; check your LinkedIn profile before publishing again.");
  return id;
}

// A video post on the member's own profile.
export async function publishLinkedInVideo(opts: { token: string; memberId: string; bytes: ArrayBuffer; thumbnail?: ArrayBuffer | null; title: string; commentary: string; pollMs?: number; timeoutMs?: number; fetchImpl?: Fetch }): Promise<string> {
  const author = personUrn(opts.memberId);
  const video = await uploadLinkedInVideo({ token: opts.token, owner: author, bytes: opts.bytes, thumbnail: opts.thumbnail, pollMs: opts.pollMs, timeoutMs: opts.timeoutMs, fetchImpl: opts.fetchImpl });
  return createLinkedInPost({ token: opts.token, author, commentary: opts.commentary, content: { media: { id: video, title: opts.title.slice(0, 200) } }, fetchImpl: opts.fetchImpl });
}

// One image, or 2 to 20 as a multi-image post, on the member's own profile.
export async function publishLinkedInImages(opts: { token: string; memberId: string; images: { bytes: ArrayBuffer; mime?: string; altText?: string }[]; commentary: string; fetchImpl?: Fetch }): Promise<string> {
  const count = opts.images.length;
  if (count === 0) throw new Error("There are no images to publish.");
  if (count > LINKEDIN_IMAGES_MAX) throw new Error(`LinkedIn accepts at most ${LINKEDIN_IMAGES_MAX} images in one post; this post has ${count}.`);
  const author = personUrn(opts.memberId);
  const ids: { id: string; altText?: string }[] = [];
  for (const image of opts.images) {
    const id = await uploadLinkedInImage({ token: opts.token, owner: author, bytes: image.bytes, mime: image.mime, fetchImpl: opts.fetchImpl });
    ids.push(image.altText ? { id, altText: image.altText.slice(0, 4000) } : { id });
  }
  const content: PostContent = count === 1 ? { media: ids[0] } : { multiImage: { images: ids } };
  return createLinkedInPost({ token: opts.token, author, commentary: opts.commentary, content, fetchImpl: opts.fetchImpl });
}

// Whether LinkedIn still accepts the sign-in: "ended" when it does not,
// "ok" when it does, "unknown" when LinkedIn could not be asked just now.
export async function linkedinSignInState(token: string, fetchImpl: Fetch = fetch): Promise<"ok" | "ended" | "unknown"> {
  try {
    const res = await fetchImpl("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return "ok";
    const text = await res.text().catch(() => "");
    return isLinkedInReconnectError(res.status, text) ? "ended" : "unknown";
  } catch {
    return "unknown";
  }
}
