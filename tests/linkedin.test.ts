import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { escapeLittleText, LINKEDIN_TEXT_MAX, linkedinCommentary, normalizePlatform, postLink, publishedAt, publishSummary, SOCIAL_PLATFORMS } from "@/lib/social/core";
import { LINKEDIN_IMAGES_MAX, linkedinSignInState, personUrn, publishLinkedInImages, publishLinkedInVideo, uploadLinkedInVideo } from "@/lib/social/linkedin";
import { buildAuthUrl, isOAuthKind, LINKEDIN_SCOPES } from "@/lib/social/oauth";
import { LINKEDIN_RECONNECT_MESSAGE } from "@/lib/social/health-core";
import { acceptsValue, MIGRATION_PROBES } from "@/lib/system-check-core";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

// A stand-in for LinkedIn's API: records every request and answers like the
// documented Videos, Images and Posts APIs.
function fakeLinkedIn(opts: { parts?: number; statuses?: string[]; override?: (call: Call) => Response | undefined } = {}): Call[] {
  const calls: Call[] = [];
  const statuses = [...(opts.statuses ?? ["PROCESSING", "AVAILABLE"])];
  let images = 0;
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const fake = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body;
    const body = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw instanceof ArrayBuffer ? raw.byteLength : raw ?? null;
    const call: Call = { url, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body };
    calls.push(call);
    const custom = opts.override?.(call);
    if (custom) return custom;
    if (url.endsWith("/rest/videos?action=initializeUpload")) {
      const size = (body as { initializeUploadRequest: { fileSizeBytes: number } }).initializeUploadRequest.fileSizeBytes;
      const n = opts.parts ?? 2;
      const step = Math.ceil(size / n);
      const uploadInstructions = Array.from({ length: n }, (_, i) => ({ uploadUrl: `https://upload.example/part-${i + 1}`, firstByte: i * step, lastByte: Math.min(size, (i + 1) * step) - 1 }));
      return reply(200, { value: { video: "urn:li:video:V1", uploadToken: "UT", uploadInstructions } });
    }
    if (url.startsWith("https://upload.example/part-")) return reply(200, null, { etag: `"etag-${url.split("-").pop()}"` });
    if (url.endsWith("/rest/videos?action=finalizeUpload")) return reply(200, null);
    if (url.includes("/rest/videos/")) return reply(200, { status: statuses.shift() ?? "AVAILABLE" });
    if (url.endsWith("/rest/images?action=initializeUpload")) {
      images += 1;
      return reply(200, { value: { uploadUrl: `https://upload.example/image-${images}`, image: `urn:li:image:I${images}` } });
    }
    if (url.startsWith("https://upload.example/image-")) return reply(201, null);
    if (url.endsWith("/rest/posts")) return reply(201, null, { "x-restli-id": "urn:li:share:7000000000000000001" });
    if (url.endsWith("/v2/userinfo")) return reply(200, { sub: "abc123", name: "Test Member" });
    return reply(404, { message: `unexpected ${url}` });
  };
  vi.stubGlobal("fetch", fake);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn post text", () => {
  it("escapes every character LinkedIn reserves, so the text is not cut short", () => {
    expect(escapeLittleText("AI (and agents) @work: 50% #1 [beta] {x} <y> a_b *c* ~d | \\")).toBe("AI \\(and agents\\) \\@work: 50% \\#1 \\[beta\\] \\{x\\} \\<y\\> a\\_b \\*c\\* \\~d \\| \\\\");
    expect(escapeLittleText("Plain words, nothing to escape.")).toBe("Plain words, nothing to escape.");
  });

  it("writes hashtags in LinkedIn's own form after the caption", () => {
    const text = linkedinCommentary("Three AI tools (free) for busy people.", ["#AI", "Automation", "#NRI_Life", "#AI"]);
    expect(text).toBe("Three AI tools \\(free\\) for busy people.\n\n{hashtag|\\#|AI} {hashtag|\\#|Automation} {hashtag|\\#|NRI\\_Life}");
  });

  it("keeps the whole text within LinkedIn's limit, cutting the caption at a word", () => {
    const long = Array.from({ length: 800 }, (_, i) => `word${i}`).join(" ");
    const text = linkedinCommentary(long, ["#AI"]);
    expect(text.length).toBeLessThanOrEqual(LINKEDIN_TEXT_MAX);
    expect(text).toMatch(/…\n\n\{hashtag\|\\#\|AI\}$/);
    expect(text.split("\n\n")[0]).toMatch(/word\d+…$/);
  });
});

describe("LinkedIn as a platform", () => {
  it("is a platform posts can be scheduled to", () => {
    expect(SOCIAL_PLATFORMS).toContain("linkedin");
    expect(normalizePlatform("LinkedIn")).toBe("linkedin");
    expect(isOAuthKind("linkedin")).toBe(true);
  });

  it("asks only for sign-in and the self-serve posting permission", () => {
    vi.stubEnv("LINKEDIN_CLIENT_ID", "client-1");
    const url = new URL(buildAuthUrl("linkedin", "https://app.example/api/social/linkedin/callback", "state-1"));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(LINKEDIN_SCOPES).not.toContain("w_organization_social");
    vi.unstubAllEnvs();
  });

  it("the database update that allows it is checked by the System check", () => {
    expect(MIGRATION_PROBES.find((p) => p.file === "0029_linkedin.sql")?.accepts).toEqual({ column: "platform", value: "linkedin" });
    // A refused value means the update is missing; the missing brand means it is there.
    expect(acceptsValue("23514")).toBe(false);
    expect(acceptsValue("23503")).toBe(true);
    const sql = readFileSync("supabase/migrations/0029_linkedin.sql", "utf8");
    expect(sql).toContain("'linkedin'");
    expect(sql).toContain("social_connections_platform_check");
    expect(sql).toContain("publish_jobs_platform_check");
    expect(sql).toContain("add column if not exists post_url text");
  });
});

describe("publishing a video to LinkedIn", () => {
  const bytes = new Uint8Array(10_000).map((_, i) => i % 251).buffer;

  it("uploads the parts in order, finishes the upload, waits for processing, then posts", async () => {
    const calls = fakeLinkedIn({ parts: 3 });
    const id = await publishLinkedInVideo({ token: "TOKEN", memberId: "abc123", bytes, title: "A title", commentary: "Hello", pollMs: 1, timeoutMs: 1000 });
    expect(id).toBe("urn:li:share:7000000000000000001");

    const init = calls[0];
    expect(init.url).toBe("https://api.linkedin.com/rest/videos?action=initializeUpload");
    expect(init.headers).toMatchObject({ Authorization: "Bearer TOKEN", "X-Restli-Protocol-Version": "2.0.0" });
    expect(init.headers["Linkedin-Version"]).toMatch(/^\d{6}$/);
    expect(init.body).toEqual({ initializeUploadRequest: { owner: "urn:li:person:abc123", fileSizeBytes: 10_000, uploadCaptions: false, uploadThumbnail: false } });

    const parts = calls.filter((c) => c.url.startsWith("https://upload.example/part-"));
    expect(parts.map((c) => c.method)).toEqual(["PUT", "PUT", "PUT"]);
    expect(parts.reduce((sum, c) => sum + (c.body as number), 0)).toBe(10_000);

    const finish = calls.find((c) => c.url.endsWith("action=finalizeUpload"));
    expect(finish?.body).toEqual({ finalizeUploadRequest: { video: "urn:li:video:V1", uploadToken: "UT", uploadedPartIds: ["etag-1", "etag-2", "etag-3"] } });

    // It asked about processing until LinkedIn said the video was ready.
    expect(calls.filter((c) => c.url.includes("/rest/videos/urn%3Ali%3Avideo%3AV1")).length).toBe(2);

    const post = calls[calls.length - 1];
    expect(post.url).toBe("https://api.linkedin.com/rest/posts");
    expect(post.body).toEqual({
      author: "urn:li:person:abc123",
      commentary: "Hello",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content: { media: { id: "urn:li:video:V1", title: "A title" } },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    });
  });

  it("stops with a clear reason when LinkedIn cannot process the video", async () => {
    fakeLinkedIn({ statuses: ["PROCESSING_FAILED"] });
    await expect(uploadLinkedInVideo({ token: "T", owner: personUrn("m"), bytes, pollMs: 1, timeoutMs: 1000 })).rejects.toThrow("could not process the video");
  });

  it("posts anyway when the processing state cannot be read", async () => {
    const calls = fakeLinkedIn({ override: (call) => (call.url.includes("/rest/videos/") ? new Response("{}", { status: 403 }) : undefined) });
    await expect(publishLinkedInVideo({ token: "T", memberId: "m", bytes, title: "t", commentary: "c", pollMs: 1, timeoutMs: 1000 })).resolves.toMatch(/^urn:li:share:/);
    expect(calls.some((c) => c.url.endsWith("/rest/posts"))).toBe(true);
  });

  it("says “Connect again” when LinkedIn no longer accepts the sign-in", async () => {
    fakeLinkedIn({ override: (call) => (call.url.includes("initializeUpload") ? new Response(JSON.stringify({ message: "Expired token", serviceErrorCode: 65601 }), { status: 401 }) : undefined) });
    await expect(publishLinkedInVideo({ token: "T", memberId: "m", bytes, title: "t", commentary: "c" })).rejects.toThrow(LINKEDIN_RECONNECT_MESSAGE);
  });

  it("reports LinkedIn's own reason for any other refusal", async () => {
    fakeLinkedIn({ override: (call) => (call.url.endsWith("/rest/posts") ? new Response(JSON.stringify({ message: "Field length too long" }), { status: 422 }) : undefined) });
    await expect(publishLinkedInVideo({ token: "T", memberId: "m", bytes, title: "t", commentary: "c", pollMs: 1 })).rejects.toThrow("LinkedIn post failed: Field length too long");
  });
});

describe("publishing images to LinkedIn", () => {
  const image = { bytes: new Uint8Array([1, 2, 3]).buffer, mime: "image/png" };

  it("posts one image as a single-image post", async () => {
    const calls = fakeLinkedIn();
    await publishLinkedInImages({ token: "T", memberId: "m", images: [{ ...image, altText: "Slide 1" }], commentary: "c" });
    const upload = calls.find((c) => c.url === "https://upload.example/image-1");
    expect(upload?.method).toBe("PUT");
    expect(upload?.headers).toMatchObject({ Authorization: "Bearer T", "Content-Type": "image/png" });
    expect((calls[calls.length - 1].body as { content: unknown }).content).toEqual({ media: { id: "urn:li:image:I1", altText: "Slide 1" } });
  });

  it("posts a carousel as one multi-image post, in order", async () => {
    const calls = fakeLinkedIn();
    await publishLinkedInImages({ token: "T", memberId: "m", images: [image, image, image], commentary: "c" });
    expect((calls[calls.length - 1].body as { content: unknown }).content).toEqual({ multiImage: { images: [{ id: "urn:li:image:I1" }, { id: "urn:li:image:I2" }, { id: "urn:li:image:I3" }] } });
  });

  it("refuses more images than LinkedIn takes, before uploading any", async () => {
    const calls = fakeLinkedIn();
    await expect(publishLinkedInImages({ token: "T", memberId: "m", images: Array.from({ length: LINKEDIN_IMAGES_MAX + 1 }, () => image), commentary: "c" })).rejects.toThrow("at most 20");
    expect(calls).toHaveLength(0);
  });
});

describe("whether the LinkedIn sign-in still works", () => {
  it("is ok, ended or unknown from LinkedIn's answer", async () => {
    fakeLinkedIn();
    expect(await linkedinSignInState("T")).toBe("ok");
    fakeLinkedIn({ override: () => new Response("{}", { status: 401 }) });
    expect(await linkedinSignInState("T")).toBe("ended");
    fakeLinkedIn({ override: () => new Response("{}", { status: 503 }) });
    expect(await linkedinSignInState("T")).toBe("unknown");
  });
});

describe("where a post went", () => {
  it("builds the address of a live post from the id each service returned", () => {
    expect(postLink("youtube", "dQw4w9WgXcQ")).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(postLink("facebook", "111_222")).toBe("https://www.facebook.com/111_222");
    expect(postLink("facebook", "333", "111")).toBe("https://www.facebook.com/111/videos/333/");
    expect(postLink("linkedin", "urn:li:share:7000000000000000001")).toBe("https://www.linkedin.com/feed/update/urn:li:share:7000000000000000001/");
    // Instagram's address cannot be built from its id; it is asked for when the post is made.
    expect(postLink("instagram", "17890000000000000")).toBeNull();
    expect(postLink("youtube", null)).toBeNull();
    expect(postLink("linkedin", "not-a-urn")).toBeNull();
  });

  it("says how many of its channels have published a post, and which", () => {
    expect(publishSummary([]).text).toBe("Not scheduled to any channel yet.");
    expect(publishSummary([{ platform: "youtube", status: "queued" }]).text).toBe("Not published yet: scheduled for 1 channel.");
    const some = publishSummary([
      { platform: "youtube", status: "published" },
      { platform: "instagram", status: "failed" },
      { platform: "linkedin", status: "published" },
      { platform: "facebook", status: "canceled" },
    ]);
    expect(some).toEqual({ published: 2, total: 3, tone: "some", text: "Published on 2 of 3 channels: YouTube, LinkedIn." });
    expect(publishSummary([{ platform: "youtube", status: "published" }, { platform: "linkedin", status: "published" }]).text).toBe("Published on all 2 channels: YouTube, LinkedIn.");
    expect(publishSummary([{ platform: "linkedin", status: "published" }]).text).toBe("Published on its channel: LinkedIn.");
  });

  it("gives the moment a post went out only once it has", () => {
    expect(publishedAt({ platform: "youtube", status: "published", published_at: "2026-11-24T10:00:00Z", updated_at: "2026-11-24T10:00:05Z" })).toBe("2026-11-24T10:00:00Z");
    expect(publishedAt({ platform: "youtube", status: "published", updated_at: "2026-11-24T10:00:05Z" })).toBe("2026-11-24T10:00:05Z");
    expect(publishedAt({ platform: "youtube", status: "queued", updated_at: "2026-11-24T10:00:05Z" })).toBeNull();
  });
});

describe("publishing now", () => {
  it("knows when a channel is going out, so the post page follows it", async () => {
    const { publishingNow } = await import("@/lib/social/core");
    const now = new Date("2026-11-24T12:00:00Z");
    expect(publishingNow([{ platform: "youtube", status: "publishing" }], now)).toBe(true);
    expect(publishingNow([{ platform: "youtube", status: "queued", scheduled_at: "2026-11-24T12:00:30Z" }], now)).toBe(true);
    expect(publishingNow([{ platform: "youtube", status: "queued", scheduled_at: "2026-11-25T09:00:00Z" }], now)).toBe(false);
    expect(publishingNow([{ platform: "youtube", status: "published" }], now)).toBe(false);
  });
});
