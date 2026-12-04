import { describe, expect, it } from "vitest";
import { failureLine, overduePosts, redactReason } from "@/lib/social/publish-direct-core";

const now = new Date("2026-12-03T04:00:00Z");
const job = (content_id: string, scheduled_at: string) => ({ content_id, brand_id: "b", scheduled_at });

describe("posts missed while nothing could publish are spread, not sent at once", () => {
  it("moves posts more than two hours late, oldest first, each post once (all its channels)", () => {
    const jobs = [job("c", "2026-12-02T05:00:00Z"), job("a", "2026-12-01T01:00:00Z"), job("a", "2026-12-01T01:00:00Z"), job("b", "2026-12-01T08:30:00Z")];
    expect(overduePosts(jobs, now).map((j) => j.content_id)).toEqual(["a", "b", "c"]);
  });
  it("a post only a little late (the runner's timer lags) goes out at once", () => {
    expect(overduePosts([job("x", "2026-12-03T03:10:00Z"), job("y", "2026-12-03T01:59:00Z")], now).map((j) => j.content_id)).toEqual(["y"]);
  });
  it("ignores a job without a readable time", () => {
    expect(overduePosts([job("z", "not a date")], now)).toEqual([]);
  });
});

describe("the log says which channel failed and why, without anything private", () => {
  it("names the channel, the post's id start and the reason", () => {
    expect(failureLine({ platform: "instagram", content_id: "801670a4-1111-2222", error: "Instagram processing ERROR", updated_at: "2026-12-04T14:31:40.123Z" })).toBe(
      "Instagram, post 801670a4 (2026-12-04T14:31 UTC): Instagram processing ERROR",
    );
  });
  it("removes web addresses and key-like strings", () => {
    const said = redactReason("Instagram container failed: could not fetch https://f000.backblazeb2.com/file/x/y.mp4?Authorization=abc token EAAGm0PX4ZCpsBAKZBxyz1234567890abcdefghij");
    expect(said).toBe("Instagram container failed: could not fetch [address] token [key]");
  });
  it("keeps it short and says so when nothing was recorded", () => {
    expect(redactReason("x".repeat(20) + " " + "word ".repeat(200)).length).toBeLessThanOrEqual(300);
    expect(redactReason(null)).toBe("No reason was recorded.");
  });
});
