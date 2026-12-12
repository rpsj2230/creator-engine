import "server-only";
import { isMetaReconnectError } from "./health-core";
import { META_VERSION } from "./oauth";

const GRAPH = `https://graph.facebook.com/${META_VERSION}`;
// Instagram signed in with its own login (no Facebook Page) is reached on
// Instagram's host, with the same requests.
export const IG_GRAPH = `https://graph.instagram.com/${META_VERSION}`;
export const instagramHost = (login: string | undefined): string => (login === "instagram" ? IG_GRAPH : GRAPH);

// Instagram's own words for a failed upload (its "status" field, e.g. "Error:
// Media upload has failed with error code 2207026"), so the post's page and
// the publisher's log say why, not just "ERROR".
export const igReason = (status: string | undefined): string => {
  const said = (status ?? "").replace(/\s+/g, " ").trim();
  return said && !/^(error|expired)$/i.test(said) ? ` (${said.slice(0, 200)})` : "";
};

// Posts a video to a Facebook Page by handing Meta a public (signed) URL it
// pulls from. Returns the post/video id.
export async function publishFacebookVideo(opts: { pageId: string; pageToken: string; videoUrl: string; caption: string }): Promise<string> {
  const res = await fetch(`${GRAPH}/${opts.pageId}/videos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_url: opts.videoUrl, description: opts.caption, access_token: opts.pageToken }),
  });
  const data = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !data.id) throw new Error(`Facebook publish failed: ${data.error?.message ?? `HTTP ${res.status}`}`);
  return data.id;
}

// Sets the cover of a video already on the Page. Facebook takes the image as
// a file (not an address), at most 10 MB, and only for a video on a Page.
export async function setFacebookThumbnail(opts: { videoId: string; pageToken: string; bytes: ArrayBuffer; mime?: string; fetchImpl?: typeof fetch }): Promise<void> {
  const form = new FormData();
  form.append("source", new Blob([opts.bytes], { type: opts.mime ?? "image/jpeg" }), "cover.jpg");
  form.append("is_preferred", "true");
  form.append("access_token", opts.pageToken);
  const res = await (opts.fetchImpl ?? fetch)(`${GRAPH}/${opts.videoId}/thumbnails`, { method: "POST", body: form });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(`Facebook did not take the cover: ${data.error?.message ?? `HTTP ${res.status}`}`);
  }
}

// Publishes an Instagram Reel: create a container from a public video URL, poll
// until processing finishes, then publish. Returns the media id.
export async function publishInstagramReel(opts: {
  igUserId: string;
  token: string;
  videoUrl: string;
  caption: string;
  pollMs?: number;
  timeoutMs?: number;
  graph?: string;
  // A public JPEG shown as the reel's cover (Instagram shows its middle square in the feed).
  coverUrl?: string | null;
  // Up to 3 Instagram usernames invited as collaborators ("Collab" post).
  collaborators?: string[];
}): Promise<string> {
  const host = opts.graph ?? GRAPH;
  const create = await fetch(`${host}/${opts.igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_type: "REELS", video_url: opts.videoUrl, caption: opts.caption, ...(opts.coverUrl ? { cover_url: opts.coverUrl } : {}), ...collab(opts.collaborators), access_token: opts.token }),
  });
  const cj = (await create.json()) as { id?: string; error?: { message?: string } };
  if (!create.ok || !cj.id) throw new Error(`Instagram container failed: ${cj.error?.message ?? `HTTP ${create.status}`}`);
  const containerId = cj.id;

  const interval = opts.pollMs ?? 10_000;
  const deadline = Date.now() + (opts.timeoutMs ?? 4 * 60_000);
  for (;;) {
    await new Promise((r) => setTimeout(r, interval));
    const st = await fetch(`${host}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(opts.token)}`);
    const sj = (await st.json()) as { status_code?: string; status?: string };
    if (sj.status_code === "FINISHED") break;
    if (sj.status_code === "ERROR" || sj.status_code === "EXPIRED") throw new Error(`Instagram processing ${sj.status_code}${igReason(sj.status)}`);
    if (Date.now() > deadline) throw new Error("Instagram processing timed out; it may still finish — check Instagram before retrying.");
  }

  const pub = await fetch(`${host}/${opts.igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: containerId, access_token: opts.token }),
  });
  const pj = (await pub.json()) as { id?: string; error?: { message?: string } };
  if (!pub.ok || !pj.id) throw new Error(`Instagram publish failed: ${pj.error?.message ?? `HTTP ${pub.status}`}`);
  return pj.id;
}

// Shares to the account's Instagram Story: a video (at most 60 seconds) or an
// image, from a public URL. Same steps as a Reel: container, wait, publish.
export async function publishInstagramStory(opts: { igUserId: string; token: string; videoUrl?: string | null; imageUrl?: string | null; graph?: string; pollMs?: number; timeoutMs?: number }): Promise<string> {
  const host = opts.graph ?? GRAPH;
  const media = opts.videoUrl ? { video_url: opts.videoUrl } : opts.imageUrl ? { image_url: opts.imageUrl } : null;
  if (!media) throw new Error("Nothing to share to the Story.");
  const create = await fetch(`${host}/${opts.igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_type: "STORIES", ...media, access_token: opts.token }),
  });
  const cj = (await create.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!create.ok || !cj.id) throw new Error(`Instagram story container failed: ${cj.error?.message ?? `HTTP ${create.status}`}`);
  const interval = opts.pollMs ?? 5_000;
  const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
  for (;;) {
    const st = await fetch(`${host}/${cj.id}?fields=status_code,status&access_token=${encodeURIComponent(opts.token)}`);
    const sj = (await st.json().catch(() => ({}))) as { status_code?: string; status?: string };
    if (sj.status_code === "FINISHED" || (!opts.videoUrl && !sj.status_code)) break;
    if (sj.status_code === "ERROR" || sj.status_code === "EXPIRED") throw new Error(`Instagram story processing ${sj.status_code}${igReason(sj.status)}`);
    if (Date.now() > deadline) throw new Error("Instagram was still processing the story; it was not shared.");
    await new Promise((r) => setTimeout(r, interval));
  }
  const pub = await fetch(`${host}/${opts.igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: cj.id, access_token: opts.token }),
  });
  const pj = (await pub.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!pub.ok || !pj.id) throw new Error(`Instagram story publish failed: ${pj.error?.message ?? `HTTP ${pub.status}`}`);
  return pj.id;
}

// The collaborators field of an Instagram container: a list of up to three
// usernames, left out entirely when there are none.
function collab(usernames: string[] | undefined): { collaborators?: string[] } {
  const list = (usernames ?? []).filter(Boolean).slice(0, 3);
  return list.length > 0 ? { collaborators: list } : {};
}

// An Instagram error from making the container, before anything was posted:
// safe to try again without collaborators.
export function isInstagramContainerError(message: string): boolean {
  return /^Instagram (container|image|carousel) failed/.test(message);
}

// Invites another Facebook Page to share a video posted on this Page. The
// other Page accepts it in its own notifications; until then only this Page
// shows the video. Facebook allows 10 invitations a day per Page.
export async function inviteFacebookCollaborator(opts: { videoId: string; pageToken: string; targetPageId: string; fetchImpl?: typeof fetch }): Promise<void> {
  const res = await (opts.fetchImpl ?? fetch)(`${GRAPH}/${opts.videoId}/collaborators`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_id: opts.targetPageId, access_token: opts.pageToken }),
  });
  const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
  if (!res.ok || data.success === false) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
}

// ------------------------------------------------------------------ images
// Instagram accepts at most this many images in one carousel through its API.
export const INSTAGRAM_CAROUSEL_MAX = 10;

type GraphReply = { id?: string; post_id?: string; error?: { message?: string } };

async function graphPost(path: string, body: Record<string, unknown>, what: string, host: string = GRAPH): Promise<GraphReply & { id: string }> {
  const res = await fetch(`${host}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json()) as GraphReply;
  if (!res.ok || !data.id) throw new Error(`${what} failed: ${data.error?.message ?? `HTTP ${res.status}`}`);
  return data as GraphReply & { id: string };
}

// Waits until Instagram has finished preparing a container.
async function waitForContainer(containerId: string, token: string, opts: { pollMs?: number; timeoutMs?: number; graph?: string }): Promise<void> {
  const host = opts.graph ?? GRAPH;
  const interval = opts.pollMs ?? 3000;
  const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
  for (;;) {
    const st = await fetch(`${host}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    const sj = (await st.json()) as { status_code?: string; status?: string };
    if (sj.status_code === "FINISHED") return;
    if (sj.status_code === "ERROR" || sj.status_code === "EXPIRED") throw new Error(`Instagram processing ${sj.status_code}${igReason(sj.status)}`);
    if (Date.now() > deadline) throw new Error("Instagram processing timed out; it may still finish — check Instagram before retrying.");
    await new Promise((r) => setTimeout(r, interval));
  }
}

// Publishes one image, or several as a carousel, to Instagram from public
// (signed) URLs. Returns the media id.
export async function publishInstagramImages(opts: { igUserId: string; token: string; imageUrls: string[]; caption: string; pollMs?: number; timeoutMs?: number; graph?: string; collaborators?: string[] }): Promise<string> {
  const host = opts.graph ?? GRAPH;
  const urls = opts.imageUrls;
  if (urls.length === 0) throw new Error("There are no images to publish.");
  if (urls.length > INSTAGRAM_CAROUSEL_MAX) throw new Error(`Instagram accepts at most ${INSTAGRAM_CAROUSEL_MAX} images in a carousel; this post has ${urls.length}. Shorten it, or post it by hand from the kit.`);

  let containerId: string;
  if (urls.length === 1) {
    containerId = (await graphPost(`${opts.igUserId}/media`, { image_url: urls[0], caption: opts.caption, ...collab(opts.collaborators), access_token: opts.token }, "Instagram image", host)).id;
  } else {
    const children: string[] = [];
    for (const [index, url] of urls.entries()) {
      children.push((await graphPost(`${opts.igUserId}/media`, { image_url: url, is_carousel_item: true, access_token: opts.token }, `Instagram slide ${index + 1}`, host)).id);
    }
    // Collaborators go on the carousel itself, not on its slides.
    containerId = (await graphPost(`${opts.igUserId}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: opts.caption, ...collab(opts.collaborators), access_token: opts.token }, "Instagram carousel", host)).id;
  }
  await waitForContainer(containerId, opts.token, opts);
  return (await graphPost(`${opts.igUserId}/media_publish`, { creation_id: containerId, access_token: opts.token }, "Instagram publish", host)).id;
}

// Publishes one photo, or several as a single multi-photo post, to a Facebook
// Page from public (signed) URLs. Returns the post id.
export async function publishFacebookPhotos(opts: { pageId: string; pageToken: string; imageUrls: string[]; caption: string }): Promise<string> {
  const urls = opts.imageUrls;
  if (urls.length === 0) throw new Error("There are no images to publish.");
  if (urls.length === 1) {
    const one = await graphPost(`${opts.pageId}/photos`, { url: urls[0], caption: opts.caption, access_token: opts.pageToken }, "Facebook photo");
    return one.post_id ?? one.id;
  }
  // Each photo is uploaded unpublished, then one post attaches them all in order.
  const photoIds: string[] = [];
  for (const [index, url] of urls.entries()) {
    photoIds.push((await graphPost(`${opts.pageId}/photos`, { url, published: false, access_token: opts.pageToken }, `Facebook photo ${index + 1}`)).id);
  }
  return (await graphPost(`${opts.pageId}/feed`, { message: opts.caption, attached_media: photoIds.map((id) => ({ media_fbid: id })), access_token: opts.pageToken }, "Facebook post")).id;
}

// Whether Meta still accepts a Page token: "ended" when it does not (the app
// was removed in Facebook's settings, the password changed, or Meta withdrew
// it), "ok" when it does, "unknown" when Meta could not be asked just now.
export async function metaAccessState(token: string, fetchImpl: typeof fetch = fetch, host: string = GRAPH): Promise<"ok" | "ended" | "unknown"> {
  try {
    const res = await fetchImpl(`${host}/me?fields=id&access_token=${encodeURIComponent(token)}`);
    if (res.ok) return "ok";
    const text = await res.text().catch(() => "");
    let code = 0;
    try {
      code = Number((JSON.parse(text) as { error?: { code?: number } }).error?.code ?? 0);
    } catch {
      /* not JSON */
    }
    return code === 190 || isMetaReconnectError(text) ? "ended" : "unknown";
  } catch {
    return "unknown";
  }
}

// The public address of a published Instagram post. Best effort: null when
// Meta does not give it.
export async function instagramPermalink(mediaId: string, token: string, fetchImpl: typeof fetch = fetch, host: string = GRAPH): Promise<string | null> {
  try {
    const res = await fetchImpl(`${host}/${encodeURIComponent(mediaId)}?fields=permalink&access_token=${encodeURIComponent(token)}`);
    if (!res.ok) return null;
    const link = ((await res.json()) as { permalink?: string }).permalink;
    return typeof link === "string" && /^https:\/\/(www\.)?instagram\.com\//.test(link) ? link : null;
  } catch {
    return null;
  }
}

// The Instagram account's username (without "@"), as Instagram has it, so
// captions name the account the post goes to. Best effort: null when
// Instagram does not answer in time.
export async function instagramUsername(igUserId: string, token: string, fetchImpl: typeof fetch = fetch, host: string = GRAPH): Promise<string | null> {
  try {
    const res = await fetchImpl(`${host}/${encodeURIComponent(igUserId)}?fields=username&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const name = ((await res.json()) as { username?: unknown }).username;
    return typeof name === "string" && /^[A-Za-z0-9_.]{1,30}$/.test(name) ? name : null;
  } catch {
    return null;
  }
}
