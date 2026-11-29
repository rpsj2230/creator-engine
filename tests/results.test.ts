import { describe, expect, it } from "vitest";
import { hookStyle, instagramNeedsPermission, learnFromResults, MIN_POSTS, parseInstagramInsights, parseYouTubeAnalytics, parseYouTubeStats, resultsBrief, scoreResults, youtubeAnalyticsUrl, youtubeRefusal, type PostResult, type ResultPost } from "@/lib/social/results-core";

const yt = (views: number, watchedPct: number | null, likes = 0): PostResult => ({ platform: "youtube", views, watchedPct, watchedSeconds: null, likes, comments: 0, shares: 0, saves: 0 });
const post = (id: string, hook: string, pillar: string, results: PostResult[], seconds = 48, title = `Post ${id}`): ResultPost => ({ id, title, hook, pillar, format: "short_video", seconds, publishedAt: null, results });

describe("reading results", () => {
  it("reads YouTube Analytics rows by their column names", () => {
    const json = {
      columnHeaders: [{ name: "video" }, { name: "views" }, { name: "averageViewDuration" }, { name: "averageViewPercentage" }, { name: "likes" }, { name: "comments" }, { name: "shares" }],
      rows: [["abc", 1200, 31, 64.25, 40, 3, 7]],
    };
    const got = parseYouTubeAnalytics(json).get("abc");
    expect(got).toMatchObject({ views: 1200, watchedPct: 64.3, watchedSeconds: 31, likes: 40, comments: 3, shares: 7 });
    expect(decodeURIComponent(youtubeAnalyticsUrl(["a", "b"], "2026-11-01", "2026-11-29"))).toContain("filters=video==a,b");
  });

  it("falls back to the plain statistics, and says why Analytics refused", () => {
    expect(parseYouTubeStats({ items: [{ id: "x", statistics: { viewCount: "90", likeCount: "4", commentCount: "1" } }] }).get("x")).toMatchObject({ views: 90, likes: 4, watchedPct: null });
    expect(youtubeRefusal(403, '{"error":{"errors":[{"reason":"accessNotConfigured"}]}}')).toBe("api-off");
    expect(youtubeRefusal(403, "Request had insufficient authentication scopes.")).toBe("reconnect");
    expect(youtubeRefusal(500, "")).toBeNull();
  });

  it("reads Instagram insights, watch time in milliseconds, as a share of the video", () => {
    const json = { data: [{ name: "views", values: [{ value: 500 }] }, { name: "reach", values: [{ value: 420 }] }, { name: "ig_reels_avg_watch_time", values: [{ value: 24000 }] }, { name: "saved", total_value: { value: 9 } }] };
    expect(parseInstagramInsights(json, 48)).toMatchObject({ views: 500, watchedSeconds: 24, watchedPct: 50, saves: 9 });
    expect(instagramNeedsPermission(400, '{"error":{"message":"(#10) Application does not have permission for this action","type":"OAuthException"}}')).toBe(true);
  });
});

describe("learning from results", () => {
  it("names the style of an opening line", () => {
    expect(hookStyle("Stop asking AI questions. Start giving it a brief.")).toBe("Stop doing X, start doing Y");
    expect(hookStyle("Most NRIs get this wrong.")).toBe("Common mistake");
    expect(hookStyle("Five things to do in your first week abroad.")).toBe("Number or list");
    expect(hookStyle("Why does your AI keep giving vague answers?")).toBe("Why question");
    expect(hookStyle("Nobody tells you this about moving abroad.")).toBe("Nobody tells you");
  });

  it("ranks posts within each platform, mostly by how much was watched", () => {
    const posts = [post("a", "x", "AI", [yt(100, 80)]), post("b", "y", "AI", [yt(5000, 20)]), post("c", "z", "AI", [yt(300, 50)])];
    const scores = scoreResults(posts);
    expect((scores.get("a") ?? 0) > (scores.get("b") ?? 0)).toBe(true);
  });

  it("says nothing until there are enough posts, then names what works", () => {
    const few = learnFromResults([post("a", "Stop this.", "AI", [yt(100, 70)])]);
    expect(few.ready).toBe(false);
    expect(resultsBrief(few)).toBe("");
    const many = Array.from({ length: MIN_POSTS + 4 }, (_, i) =>
      post(String(i), i % 2 ? "Most people do this wrong." : "Here is a thing.", i % 2 ? "Money" : "AI", [yt(100 + i, i % 2 ? 70 + i : 20 + i)], i % 2 ? 40 : 70),
    );
    const l = learnFromResults(many);
    expect(l.ready).toBe(true);
    expect(l.top[0].hook).toBe("Most people do this wrong.");
    expect(l.styles[0].name).toBe("Common mistake");
    expect(l.pillars[0].name).toBe("Money");
    expect(l.bestLength).toBe("35 to 45 seconds");
    const brief = resultsBrief(l);
    expect(brief).toContain("WHAT THIS AUDIENCE WATCHES");
    expect(brief).toContain("never copy the hooks word for word");
  });
});
