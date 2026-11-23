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
