import "server-only";
import { META_VERSION } from "./oauth";

const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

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

// Publishes an Instagram Reel: create a container from a public video URL, poll
// until processing finishes, then publish. Returns the media id.
export async function publishInstagramReel(opts: {
  igUserId: string;
  token: string;
  videoUrl: string;
  caption: string;
  pollMs?: number;
  timeoutMs?: number;
}): Promise<string> {
  const create = await fetch(`${GRAPH}/${opts.igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_type: "REELS", video_url: opts.videoUrl, caption: opts.caption, access_token: opts.token }),
  });
  const cj = (await create.json()) as { id?: string; error?: { message?: string } };
  if (!create.ok || !cj.id) throw new Error(`Instagram container failed: ${cj.error?.message ?? `HTTP ${create.status}`}`);
  const containerId = cj.id;

  const interval = opts.pollMs ?? 10_000;
  const deadline = Date.now() + (opts.timeoutMs ?? 4 * 60_000);
  for (;;) {
    await new Promise((r) => setTimeout(r, interval));
    const st = await fetch(`${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(opts.token)}`);
    const sj = (await st.json()) as { status_code?: string };
    if (sj.status_code === "FINISHED") break;
    if (sj.status_code === "ERROR" || sj.status_code === "EXPIRED") throw new Error(`Instagram processing ${sj.status_code}`);
    if (Date.now() > deadline) throw new Error("Instagram processing timed out; it may still finish — check Instagram before retrying.");
  }

  const pub = await fetch(`${GRAPH}/${opts.igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: containerId, access_token: opts.token }),
  });
  const pj = (await pub.json()) as { id?: string; error?: { message?: string } };
  if (!pub.ok || !pj.id) throw new Error(`Instagram publish failed: ${pj.error?.message ?? `HTTP ${pub.status}`}`);
  return pj.id;
}
