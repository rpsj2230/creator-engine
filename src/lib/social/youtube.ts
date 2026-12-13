import "server-only";

// Uploads a video to the authenticated channel via a resumable session and
// returns the new video id. Our clips are small, so the bytes go in one PUT.
export async function uploadYouTubeVideo(opts: {
  accessToken: string;
  video: ArrayBuffer;
  snippet: { title: string; description: string; tags: string[]; categoryId: string };
  status: { privacyStatus: string; selfDeclaredMadeForKids: boolean };
}): Promise<string> {
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "video/mp4",
      "X-Upload-Content-Length": String(opts.video.byteLength),
    },
    body: JSON.stringify({ snippet: opts.snippet, status: opts.status }),
  });
  if (!init.ok) throw new Error(`YouTube session failed: HTTP ${init.status} ${(await init.text()).slice(0, 300)}`);
  const sessionUrl = init.headers.get("location");
  if (!sessionUrl) throw new Error("YouTube did not return an upload session URL.");

  const put = await fetch(sessionUrl, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(opts.video.byteLength) },
    body: opts.video,
  });
  if (!put.ok) throw new Error(`YouTube upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 300)}`);
  const data = (await put.json()) as { id?: string };
  if (!data.id) throw new Error("YouTube did not return a video id.");
  return data.id;
}

// Uploads a caption (subtitle) track to a video. Viewers can then auto-translate
// it to Hindi (or any language) from YouTube's CC menu. Needs the force-ssl scope.
export async function uploadYouTubeCaption(accessToken: string, opts: { videoId: string; language: string; name: string; srt: string }): Promise<void> {
  const boundary = `cap_${Math.random().toString(36).slice(2)}`;
  const meta = JSON.stringify({ snippet: { videoId: opts.videoId, language: opts.language, name: opts.name, isDraft: false } });
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${opts.srt}\r\n` +
    `--${boundary}--`;
  const res = await fetch("https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!res.ok) throw new Error(`caption upload failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

// Waits until YouTube has processed a new video (a Short's cover is only kept
// when it is set after processing). Gives up quietly after `timeoutMs`.
export async function waitForYouTubeProcessing(accessToken: string, videoId: string, opts: { timeoutMs?: number; pollMs?: number; fetchImpl?: typeof fetch } = {}): Promise<"succeeded" | "failed" | "timeout"> {
  const f = opts.fetchImpl ?? fetch;
  const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
  for (;;) {
    const res = await f(`https://www.googleapis.com/youtube/v3/videos?part=processingDetails&id=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (res.ok) {
      const data = (await res.json()) as { items?: { processingDetails?: { processingStatus?: string } }[] };
      const status = data.items?.[0]?.processingDetails?.processingStatus;
      if (status === "succeeded") return "succeeded";
      if (status === "failed" || status === "terminated") return "failed";
    }
    if (Date.now() + (opts.pollMs ?? 10_000) > deadline) return "timeout";
    await new Promise((resolve) => setTimeout(resolve, opts.pollMs ?? 10_000));
  }
}

// Sets a video's cover (YouTube calls it the thumbnail), Shorts included.
// YouTube allows this only on channels with intermediate features turned on
// (a verified phone number); otherwise it answers 403.
export async function setYouTubeThumbnail(accessToken: string, videoId: string, image: { bytes: ArrayBuffer; mime?: string }, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": image.mime ?? "image/jpeg" },
    body: image.bytes,
  });
  if (res.ok) return;
  const text = await res.text().catch(() => "");
  if (res.status === 403) throw new Error("YouTube did not take the cover: this channel cannot set custom thumbnails yet. Verify the channel's phone number at youtube.com/verify, then it is set on the next video.");
  throw new Error(`YouTube did not take the cover: HTTP ${res.status} ${text.slice(0, 160)}`);
}

// The signed-in channel's handle ("@name"), as YouTube has it, so
// descriptions name the channel the video goes to. Best effort: null when
// YouTube does not answer in time or the channel has no handle.
export async function youtubeChannelHandle(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const items = ((await res.json()) as { items?: { snippet?: { customUrl?: unknown } }[] }).items;
    const handle = items?.[0]?.snippet?.customUrl;
    // An old custom address ("thebrand", from youtube.com/c/...) is not a handle.
    return typeof handle === "string" && /^@[A-Za-z0-9_.\-]{2,40}$/.test(handle) ? handle : null;
  } catch {
    return null;
  }
}
