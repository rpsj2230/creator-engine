import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { publishLinkedInVideo } from "@/lib/social/linkedin";
import { publishInstagramReel, setFacebookThumbnail } from "@/lib/social/meta";
import { setYouTubeThumbnail, waitForYouTubeProcessing } from "@/lib/social/youtube";
import { withTitleCard } from "@/lib/media/cover";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });

function record(answer: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const raw = init?.body;
    const body = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw instanceof ArrayBuffer ? raw.byteLength : (raw ?? null);
    const call = { url: String(input), method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body };
    calls.push(call);
    return answer(call);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("sending the cover to each channel", () => {
  const cover = new Uint8Array(2_000).buffer;

  it("LinkedIn: asks for a thumbnail address and uploads the cover there before finishing the video", async () => {
    const calls = record((call) => {
      if (call.url.endsWith("action=initializeUpload")) return reply(200, { value: { video: "urn:li:video:V1", uploadToken: "UT", uploadInstructions: [{ uploadUrl: "https://upload.example/part-1", firstByte: 0, lastByte: 9_999 }], thumbnailUploadUrl: "https://upload.example/thumb" } });
      if (call.url === "https://upload.example/part-1") return reply(200, null, { etag: '"e1"' });
      if (call.url === "https://upload.example/thumb") return reply(201, null);
      if (call.url.endsWith("action=finalizeUpload")) return reply(200, null);
      if (call.url.includes("/rest/videos/")) return reply(200, { status: "AVAILABLE" });
      return reply(201, null, { "x-restli-id": "urn:li:share:1" });
    });
    await publishLinkedInVideo({ token: "T", memberId: "m1", bytes: new Uint8Array(10_000).buffer, thumbnail: cover, title: "A", commentary: "B", pollMs: 1 });
    expect((calls[0].body as { initializeUploadRequest: { uploadThumbnail: boolean } }).initializeUploadRequest.uploadThumbnail).toBe(true);
    const order = calls.map((c) => c.url);
    const thumb = calls.find((c) => c.url === "https://upload.example/thumb");
    expect(thumb?.method).toBe("PUT");
    expect(thumb?.headers).toMatchObject({ "media-type-family": "STILLIMAGE", "Content-Type": "application/octet-stream" });
    expect(order.indexOf("https://upload.example/thumb")).toBeLessThan(order.findIndex((u) => u.endsWith("action=finalizeUpload")));
  });

  it("LinkedIn: a refused cover does not stop the video", async () => {
    record((call) => {
      if (call.url.endsWith("action=initializeUpload")) return reply(200, { value: { video: "urn:li:video:V1", uploadToken: "UT", uploadInstructions: [{ uploadUrl: "https://upload.example/part-1", firstByte: 0, lastByte: 9_999 }], thumbnailUploadUrl: "https://upload.example/thumb" } });
      if (call.url === "https://upload.example/part-1") return reply(200, null, { etag: '"e1"' });
      if (call.url === "https://upload.example/thumb") return reply(400, { message: "bad image" });
      if (call.url.endsWith("action=finalizeUpload")) return reply(200, null);
      if (call.url.includes("/rest/videos/")) return reply(200, { status: "AVAILABLE" });
      return reply(201, null, { "x-restli-id": "urn:li:share:2" });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(publishLinkedInVideo({ token: "T", memberId: "m1", bytes: new Uint8Array(10_000).buffer, thumbnail: cover, title: "A", commentary: "B", pollMs: 1 })).resolves.toBe("urn:li:share:2");
  });

  it("Instagram: names the cover's address when the Reel is created", async () => {
    const calls = record((call) => (call.url.includes("/media_publish") ? reply(200, { id: "IG1" }) : call.url.includes("fields=status_code") ? reply(200, { status_code: "FINISHED" }) : reply(200, { id: "C1" })));
    await publishInstagramReel({ igUserId: "u1", token: "T", videoUrl: "https://files.example/v.mp4", caption: "Hi", coverUrl: "https://files.example/c.jpg", pollMs: 1 });
    expect(calls[0].body).toMatchObject({ media_type: "REELS", cover_url: "https://files.example/c.jpg" });
  });

  it("Facebook: uploads the cover as a file to the video and makes it the one shown", async () => {
    const calls = record(() => reply(200, { success: true }));
    await setFacebookThumbnail({ videoId: "V9", pageToken: "PT", bytes: cover });
    expect(calls[0].url).toMatch(/\/V9\/thumbnails$/);
    const form = calls[0].body as FormData;
    expect(form.get("is_preferred")).toBe("true");
    expect(form.get("access_token")).toBe("PT");
    expect(form.get("source")).toBeInstanceOf(Blob);
  });

  it("YouTube: sets the cover, and says plainly when the channel may not have custom thumbnails", async () => {
    const calls = record(() => reply(200, {}));
    await setYouTubeThumbnail("T", "vid1", { bytes: cover });
    expect(calls[0].url).toContain("/upload/youtube/v3/thumbnails/set?videoId=vid1");
    expect(calls[0].headers).toMatchObject({ "Content-Type": "image/jpeg" });
    record(() => reply(403, { error: { message: "forbidden" } }));
    await expect(setYouTubeThumbnail("T", "vid1", { bytes: cover })).rejects.toThrow(/youtube\.com\/verify/);
  });

  it("YouTube: waits for processing before the cover is set, and gives up quietly", async () => {
    let n = 0;
    record(() => reply(200, { items: [{ processingDetails: { processingStatus: ++n < 3 ? "processing" : "succeeded" } }] }));
    await expect(waitForYouTubeProcessing("T", "vid1", { pollMs: 1, timeoutMs: 5_000 })).resolves.toBe("succeeded");
    record(() => reply(200, { items: [{ processingDetails: { processingStatus: "processing" } }] }));
    await expect(waitForYouTubeProcessing("T", "vid1", { pollMs: 1, timeoutMs: 5 })).resolves.toBe("timeout");
  });
});

describe("the title card", () => {
  it("is added as the last event of the caption file", () => {
    expect(withTitleCard("[Events]\nDialogue: a\n\n", "Dialogue: b")).toBe("[Events]\nDialogue: a\nDialogue: b\n");
  });
});
