import { describe, expect, it } from "vitest";
import { matchMedia, mediaScore, type MediaRef } from "@/lib/content/media-match";

const m = (id: string, over: Partial<MediaRef> = {}): MediaRef => ({ id, kind: "image", title: "", description: null, tags: [], ...over });
const post = { title: "Three things to do before you move to Singapore", hook: "Moving abroad? Do this first.", script: "Open a bank account, sort your housing and keep your documents ready.", hashtags: ["nri", "singapore", "movingabroad"], category: "nri" as const };

describe("matchMedia", () => {
  it("prefers media the owner tagged with the post's own words", () => {
    const media = [m("skyline", { title: "City skyline at night" }), m("tagged", { tags: ["Singapore", "MRT"] }), m("unrelated", { title: "Birthday cake", tags: ["party"] })];
    expect(matchMedia(post, media)).toEqual(["tagged", "skyline"]);
  });
  it("uses everyday subjects for the topic when nothing is more specific", () => {
    const ai = { title: "Give your AI agent one job", hashtags: ["ai"], category: "ai" as const };
    expect(matchMedia(ai, [m("laptop", { kind: "video", title: "Typing on a laptop" }), m("beach", { title: "Beach sunset" })])).toEqual(["laptop"]);
  });
  it("never uses media that matches nothing, the brand's own marks, or non-visual assets", () => {
    const media = [m("logo", { tags: ["singapore"] }), m("audio", { kind: "audio", tags: ["singapore"] }), m("nothing", { title: "Abstract shapes" }), m("ok", { tags: ["singapore"] })];
    expect(matchMedia(post, media, { exclude: ["logo", null, undefined] })).toEqual(["ok"]);
    expect(matchMedia(post, [m("nothing", { title: "Abstract shapes" })])).toEqual([]);
    expect(matchMedia(post, [])).toEqual([]);
  });
  it("returns the best few, best first, and keeps upload order for equal fits", () => {
    const media = Array.from({ length: 8 }, (_, i) => m(`s${i}`, { tags: ["singapore"] }));
    expect(matchMedia(post, media)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(matchMedia(post, media, { max: 2 })).toEqual(["s0", "s1"]);
    expect(matchMedia(post, [m("weak", { description: "A shot in Singapore" }), m("strong", { tags: ["singapore"], title: "Singapore bank" })])).toEqual(["strong", "weak"]);
  });
  it("scores a tag match above a title match above a description match", () => {
    const byTag = mediaScore(post, m("a", { tags: ["singapore"] }));
    const byTitle = mediaScore(post, m("b", { title: "Singapore" }));
    const byDescription = mediaScore(post, m("c", { description: "Singapore" }));
    expect(byTag).toBeGreaterThan(byTitle);
    expect(byTitle).toBeGreaterThan(byDescription);
    expect(byDescription).toBeGreaterThan(0);
  });
  it("reads Hindi words as well as English ones", () => {
    const hindi = { title: "परिवार से जुड़े रहना", hashtags: ["family"], category: "nri" as const };
    expect(matchMedia(hindi, [m("h", { tags: ["परिवार"] }), m("x", { tags: ["दफ़्तर"] })])).toEqual(["h"]);
  });
});
