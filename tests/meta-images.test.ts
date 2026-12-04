import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { INSTAGRAM_CAROUSEL_MAX, publishFacebookPhotos, publishInstagramImages } from "@/lib/social/meta";

type Call = { url: string; method: string; body: Record<string, unknown> | null };

// A stand-in for Meta's Graph API: records every request and answers with ids.
function fakeGraph(overrides: (call: Call) => unknown | undefined = () => undefined) {
  const calls: Call[] = [];
  let n = 0;
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const call: Call = { url, method: init?.method ?? "GET", body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null };
    calls.push(call);
    const custom = overrides(call);
    const payload = custom ?? (url.includes("fields=status_code") ? { status_code: "FINISHED" } : { id: `id-${++n}` });
    const failed = typeof payload === "object" && payload !== null && "error" in payload;
    return { ok: !failed, status: failed ? 400 : 200, json: async () => payload } as Response;
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("publishInstagramImages", () => {
  const base = { igUserId: "IG", token: "T", caption: "A caption #tag", pollMs: 1, timeoutMs: 1000 };

  it("publishes one image as a single post", async () => {
    const calls = fakeGraph();
    const id = await publishInstagramImages({ ...base, imageUrls: ["https://x/1.jpg"] });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.url.split("/").slice(-2).join("/"))).toEqual(["IG/media", "IG/media_publish"]);
    expect(posts[0].body).toMatchObject({ image_url: "https://x/1.jpg", caption: "A caption #tag" });
    expect(posts[0].body).not.toHaveProperty("is_carousel_item");
    expect(posts[1].body).toMatchObject({ creation_id: "id-1" });
    expect(id).toBe("id-2");
  });

  it("publishes several images as one carousel, in order, with the caption on the carousel only", async () => {
    const calls = fakeGraph();
    await publishInstagramImages({ ...base, imageUrls: ["https://x/1.jpg", "https://x/2.jpg", "https://x/3.jpg"] });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(5); // three slides, the carousel, the publish
    expect(posts.slice(0, 3).map((c) => c.body?.image_url)).toEqual(["https://x/1.jpg", "https://x/2.jpg", "https://x/3.jpg"]);
    for (const child of posts.slice(0, 3)) {
      expect(child.body).toMatchObject({ is_carousel_item: true });
      expect(child.body).not.toHaveProperty("caption");
    }
    expect(posts[3].body).toMatchObject({ media_type: "CAROUSEL", children: "id-1,id-2,id-3", caption: "A caption #tag" });
    expect(posts[4].body).toMatchObject({ creation_id: "id-4" });
    // It waited for Instagram to finish preparing the carousel before publishing.
    const statusAt = calls.findIndex((c) => c.url.includes("id-4?fields=status_code"));
    expect(statusAt).toBeGreaterThan(-1);
    expect(statusAt).toBeLessThan(calls.findIndex((c) => c.url.endsWith("IG/media_publish")));
  });

  it("refuses more images than Instagram allows, before sending anything", async () => {
    const calls = fakeGraph();
    const urls = Array.from({ length: INSTAGRAM_CAROUSEL_MAX + 1 }, (_, i) => `https://x/${i}.jpg`);
    await expect(publishInstagramImages({ ...base, imageUrls: urls })).rejects.toThrow(/at most 10/);
    await expect(publishInstagramImages({ ...base, imageUrls: [] })).rejects.toThrow(/no images/);
    expect(calls).toHaveLength(0);
  });

  it("reports Meta's own reason when a slide is refused, and stops", async () => {
    const calls = fakeGraph((c) => (c.body?.image_url === "https://x/2.jpg" ? { error: { message: "Image too small" } } : undefined));
    await expect(publishInstagramImages({ ...base, imageUrls: ["https://x/1.jpg", "https://x/2.jpg", "https://x/3.jpg"] })).rejects.toThrow("Instagram slide 2 failed: Image too small");
    expect(calls.some((c) => c.url.endsWith("media_publish"))).toBe(false);
  });

  it("does not publish when Instagram reports a processing error", async () => {
    const calls = fakeGraph((c) => (c.url.includes("fields=status_code") ? { status_code: "ERROR" } : undefined));
    await expect(publishInstagramImages({ ...base, imageUrls: ["https://x/1.jpg"] })).rejects.toThrow(/processing ERROR/);
    expect(calls.some((c) => c.url.endsWith("media_publish"))).toBe(false);
  });

  it("says Instagram's own reason when processing fails", async () => {
    fakeGraph((c) => (c.url.includes("fields=status_code") ? { status_code: "ERROR", status: "Error: Media upload has failed with error code 2207026" } : undefined));
    await expect(publishInstagramImages({ ...base, imageUrls: ["https://x/1.jpg"] })).rejects.toThrow("Instagram processing ERROR (Error: Media upload has failed with error code 2207026)");
  });
});

describe("publishFacebookPhotos", () => {
  const base = { pageId: "PAGE", pageToken: "PT", caption: "Hello" };

  it("posts one photo directly with its caption", async () => {
    const calls = fakeGraph(() => ({ id: "photo-1", post_id: "PAGE_99" }));
    expect(await publishFacebookPhotos({ ...base, imageUrls: ["https://x/1.jpg"] })).toBe("PAGE_99");
    expect(calls).toHaveLength(1);
    expect(calls[0].url.endsWith("PAGE/photos")).toBe(true);
    expect(calls[0].body).toMatchObject({ url: "https://x/1.jpg", caption: "Hello" });
  });

  it("uploads several photos unpublished, then attaches them all to one post in order", async () => {
    const calls = fakeGraph();
    const id = await publishFacebookPhotos({ ...base, imageUrls: ["https://x/1.jpg", "https://x/2.jpg"] });
    expect(calls.slice(0, 2).every((c) => c.url.endsWith("PAGE/photos") && c.body?.published === false)).toBe(true);
    expect(calls[2].url.endsWith("PAGE/feed")).toBe(true);
    expect(calls[2].body).toMatchObject({ message: "Hello", attached_media: [{ media_fbid: "id-1" }, { media_fbid: "id-2" }] });
    expect(id).toBe("id-3");
  });
});
