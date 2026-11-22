import { describe, expect, it } from "vitest";
import { csvCell, hashtagsText, kitManifest, scheduleCsv, slugify, type ExportPost } from "@/lib/content/export";

const post = (over: Partial<ExportPost> = {}): ExportPost => ({
  id: "p1",
  title: "Big AI news",
  status: "approved",
  proposed_date: "2026-02-10",
  platforms: ["instagram", "youtube"],
  caption: "Hello",
  hashtags: ["ai", "#nri"],
  hasVideo: true,
  ...over,
});

describe("csvCell", () => {
  it("quotes cells with commas, quotes or newlines", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('she said "hi"')).toBe('"she said ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });
});

describe("scheduleCsv", () => {
  it("has a header and one row per post, with a full link", () => {
    const csv = scheduleCsv([post()], "https://app.example.com/");
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Date,Title,Status,Platforms,Caption,Hashtags,Video,Link");
    expect(lines[1]).toContain("2026-02-10");
    expect(lines[1]).toContain("#ai #nri");
    expect(lines[1]).toContain("https://app.example.com/content/p1");
  });
  it("escapes a caption with a comma", () => {
    const csv = scheduleCsv([post({ caption: "Hi, there" })]);
    expect(csv).toContain('"Hi, there"');
  });
});

describe("hashtagsText", () => {
  it("prefixes each tag with a single #", () => {
    expect(hashtagsText(["ai", "#nri", "singapore"])).toBe("#ai #nri #singapore");
  });
});

describe("slugify", () => {
  it("makes a filesystem-safe slug", () => {
    expect(slugify("Big AI News! (2026)")).toBe("big-ai-news-2026");
    expect(slugify("!!!")).toBe("post");
  });
});

describe("kitManifest", () => {
  it("serializes the post metadata", () => {
    const m = JSON.parse(kitManifest(post()));
    expect(m).toMatchObject({ title: "Big AI news", status: "approved", platforms: ["instagram", "youtube"] });
  });
});
