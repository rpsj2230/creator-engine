import { describe, expect, it } from "vitest";
import { completeStoryParts, STORY_PART_SECONDS, storyCuts, storyOf, storyPartArgs, storyPartOrder, storyPartTag, STORY_TAG } from "@/lib/media/story-cuts";
import { SYSTEM_TAGS } from "@/lib/media/system-media";

describe("Instagram Story parts for videos longer than a Story", () => {
  it("leaves a video that fits one Story whole", () => {
    expect(storyCuts(45, [5, 12, 20, 33])).toEqual([]);
    expect(storyCuts(59, [10, 30, 50])).toEqual([]);
  });

  it("cuts at the last scene boundary within the limit, never mid-scene when one is near", () => {
    const parts = storyCuts(76.1, [3.2, 9.8, 17.5, 26, 33.4, 41.2, 49.9, 57.6, 64.3, 70.8]);
    expect(parts).toEqual([[0, 57.6], [57.6, 76.1]]);
    for (const [a, b] of parts) expect(b - a).toBeLessThanOrEqual(STORY_PART_SECONDS);
  });

  it("cuts at the limit when no scene ends in time, and keeps every part at least 3 seconds", () => {
    expect(storyCuts(70, [65])).toEqual([[0, 58.5], [58.5, 70]]);
    const tight = storyCuts(59.8, [58.5]);
    expect(tight.length).toBe(2);
    expect(tight[1][1] - tight[1][0]).toBeGreaterThanOrEqual(3);
    expect(tight[0][1]).toBeLessThanOrEqual(STORY_PART_SECONDS);
  });

  it("makes three parts for a long carousel video, and none past four", () => {
    const slides = Array.from({ length: 12 }, (_, i) => (i + 1) * 12);
    const parts = storyCuts(150, slides);
    expect(parts.length).toBe(3);
    expect(parts.every(([a, b]) => b - a <= STORY_PART_SECONDS)).toBe(true);
    expect(parts[parts.length - 1][1]).toBe(150);
    expect(storyCuts(400, [])).toEqual([]);
  });

  it("posts the parts in order, and only a complete set", () => {
    const part = (n: number, of: number, id = `p${n}`) => ({ id, tags: [STORY_TAG, storyOf("c1"), storyPartTag(n, of)] });
    expect(storyPartOrder(part(2, 3).tags)).toEqual({ n: 2, of: 3 });
    expect(completeStoryParts([part(2, 2), part(1, 2)]).map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(completeStoryParts([part(1, 3), part(3, 3)])).toEqual([]);
    expect(completeStoryParts([part(1, 2)])).toEqual([]);
    expect(completeStoryParts([part(1, 2), part(2, 3)])).toEqual([]);
  });

  it("cuts each part exactly, re-encoded, and keeps parts out of the clip library", () => {
    const args = storyPartArgs("in.mp4", 57.6, 76.1, "out.mp4");
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual(["-ss", "57.60", "-i", "in.mp4"]);
    expect(args[args.indexOf("-t") + 1]).toBe("18.50");
    expect(args).toContain("libx264");
    expect(args[args.length - 1]).toBe("out.mp4");
    expect(SYSTEM_TAGS).toContain(STORY_TAG);
  });
});
