import { describe, expect, it } from "vitest";
import { isSocialPlatform, normalizePlatform, parseTokens, socialCaption, tokenExpired, youtubeSnippet } from "@/lib/social/core";

describe("youtubeSnippet", () => {
  it("builds snippet + status, tags without '#', description with hashtags, public", () => {
    const { snippet, status } = youtubeSnippet({ title: "Big AI news", caption: "Hello world", hashtags: ["ai", "#nri"] });
    expect(snippet.title).toBe("Big AI news");
    expect(snippet.tags).toEqual(["ai", "nri"]);
    expect(snippet.description).toContain("Hello world");
    expect(snippet.description).toContain("#ai #nri");
    expect(status.privacyStatus).toBe("public");
    expect(status.selfDeclaredMadeForKids).toBe(false);
  });
  it("truncates an overlong title to 95 chars", () => {
    expect(youtubeSnippet({ title: "x".repeat(200), caption: "", hashtags: [] }).snippet.title).toHaveLength(95);
  });
});

describe("socialCaption", () => {
  it("joins caption and hashtags", () => {
    expect(socialCaption("Hi", ["ai", "#nri"])).toBe("Hi\n\n#ai #nri");
  });
});

describe("isSocialPlatform", () => {
  it("validates platform names", () => {
    expect(isSocialPlatform("youtube")).toBe(true);
    expect(isSocialPlatform("tiktok")).toBe(false);
  });
});

describe("normalizePlatform", () => {
  it("maps post labels to auto-publishable platforms", () => {
    expect(normalizePlatform("YouTube")).toBe("youtube");
    expect(normalizePlatform("Instagram")).toBe("instagram");
    expect(normalizePlatform("Facebook")).toBe("facebook");
    expect(normalizePlatform("WhatsApp")).toBeNull();
  });
});

describe("tokens", () => {
  it("parses valid token JSON and rejects junk", () => {
    expect(parseTokens('{"accessToken":"abc"}')?.accessToken).toBe("abc");
    expect(parseTokens("{}")).toBeNull();
    expect(parseTokens("not json")).toBeNull();
    expect(parseTokens(null)).toBeNull();
  });
  it("detects expiry with skew", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(tokenExpired({ accessToken: "a", expiresAt: now + 30 })).toBe(true); // within skew
    expect(tokenExpired({ accessToken: "a", expiresAt: now + 600 })).toBe(false);
    expect(tokenExpired({ accessToken: "a" })).toBe(false); // no expiry known
  });
});
