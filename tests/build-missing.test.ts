import { describe, expect, it } from "vitest";
import { outputState, planBuild, takesSlides, type BuildState } from "@/lib/media/build-missing-core";

const video: BuildState = { format: "short_video", renderStatus: "none", hasScript: true, hasVoice: false, hasVideo: false, footage: false, slidesStatus: "none", slideCount: 0 };

describe("starting what a post is missing", () => {
  it("records the voice of a post approved with nothing built", () => {
    expect(planBuild(video, 0)).toEqual({ video: "voice", slides: false, stuck: null });
  });
  it("assembles the video again when the voice is already there", () => {
    expect(planBuild({ ...video, renderStatus: "failed", hasVoice: true }, 1).video).toBe("video");
  });
  it("leaves alone a post being made, finished, or cut from the owner's footage", () => {
    for (const renderStatus of ["voicing", "voiced", "rendering"]) expect(planBuild({ ...video, renderStatus }, 0)).toEqual({ video: null, slides: false, stuck: null });
    expect(planBuild({ ...video, hasVideo: true, renderStatus: "ready" }, 0).video).toBeNull();
    expect(planBuild({ ...video, footage: true, renderStatus: "failed" }, 0).video).toBeNull();
  });
  it("makes again a video kept from before the words changed", () => {
    // After an edit or rewrite before approval the old video no longer matches
    // ("none"); a failed rebuild is tried again.
    expect(planBuild({ ...video, hasVideo: true, hasVoice: true, renderStatus: "none" }, 0).video).toBe("video");
    expect(planBuild({ ...video, hasVideo: true, hasVoice: false, renderStatus: "none" }, 0).video).toBe("voice");
    expect(planBuild({ ...video, hasVideo: true, hasVoice: true, renderStatus: "failed" }, 0).video).toBe("video");
  });
  it("stops after a few tries and says why", () => {
    const plan = planBuild({ ...video, renderStatus: "failed" }, 3);
    expect(plan.video).toBeNull();
    expect(plan.stuck).toMatch(/3 tries/);
    expect(planBuild({ ...video, hasScript: false }, 0).stuck).toMatch(/no script/);
  });
  it("draws the slides of a carousel that has none", () => {
    expect(takesSlides("Carousel")).toBe(true);
    expect(takesSlides("short_video")).toBe(false);
    expect(planBuild({ ...video, format: "carousel", hasVideo: true }, 0).slides).toBe(true);
    // Carousels and image posts go out as images: no video is made from them.
    expect(planBuild({ ...video, format: "carousel", hasVideo: false, hasVoice: false }, 0).video).toBeNull();
    expect(planBuild({ ...video, format: "image", hasVideo: false, hasVoice: true }, 0).video).toBeNull();
    expect(planBuild({ ...video, format: "short_video", hasVideo: false, hasVoice: false }, 0).video).toBe("voice");
    expect(planBuild({ ...video, format: "carousel", hasVideo: true, slidesStatus: "pending" }, 0).slides).toBe(false);
  });
});

describe("what Needs me shows", () => {
  const base = { format: "short_video", hasVideo: false, renderStatus: "none", slideCount: 0, slidesStatus: "none" };
  it("is ready to schedule only with the finished video (or slides for a carousel)", () => {
    expect(outputState({ ...base, hasVideo: true, renderStatus: "rendered" })).toEqual({ label: "video ready", ready: true, building: false });
    expect(outputState({ ...base, format: "carousel", slideCount: 6 }).ready).toBe(true);
    expect(outputState({ ...base, slideCount: 6 }).ready).toBe(false);
  });
  it("shows a post with nothing yet as being made, not ready", () => {
    expect(outputState(base)).toEqual({ label: "video starting", ready: false, building: true });
    expect(outputState({ ...base, renderStatus: "voicing" })).toEqual({ label: "video being made", ready: false, building: true });
  });
  it("shows a post that failed every try as could not be built", () => {
    expect(outputState({ ...base, renderStatus: "failed", stuck: "fetch failed" })).toEqual({ label: "could not be built", ready: false, building: false });
  });
});

describe("a post whose video is being made again", () => {
  it("is not ready to schedule until the new version is finished", () => {
    const state = outputState({ format: "short_video", hasVideo: true, renderStatus: "voicing", slideCount: 0, slidesStatus: "none" });
    expect(state.ready).toBe(false);
    expect(state.label).toBe("new video being made");
  });
});
