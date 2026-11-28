// Every approved post must have its video (and its slide images, for a
// carousel or image post): they are made after the script is approved, never
// before. This decides, for one post, what still has to be started. Pure:
// the rules are tested directly.
//
// A post can be left with nothing built when:
// - it was approved straight from "Fix and approve" (the build only starts
//   when a post first becomes ready for approval);
// - its voiceover or video failed (a network error, a run cut short).
// Each is started again by itself, a few times at most, so a post that
// fails the same way every time is shown to the owner instead of looping.

export const AUTO_BUILD_ACTION = "media.auto_build";
export const MAX_AUTO_BUILDS = 3;

// Video parts that are being made right now: nothing to start.
const IN_PROGRESS = new Set(["voicing", "voiced", "rendering"]);
const SLIDES_IN_PROGRESS = new Set(["pending", "rendering"]);
// A video that no longer matches its post's words.
const STALE = new Set(["none", "failed", ""]);

export type BuildState = {
  format: string | null;
  renderStatus: string | null;
  hasScript: boolean;
  hasVoice: boolean;
  hasVideo: boolean;
  // The post is cut from the owner's own footage: built by its own queue.
  footage: boolean;
  slidesStatus: string | null;
  slideCount: number;
};

export type BuildPlan = {
  // "voice": record the voiceover (the video follows by itself);
  // "video": the voiceover exists, assemble the video again.
  video: "voice" | "video" | null;
  slides: boolean;
  // Why nothing more can be started by itself (shown to the owner).
  stuck: string | null;
};

// The same formats as the slide queue (carousel and image posts).
export const takesSlides = (format: string | null | undefined) => ["carousel", "image"].includes(String(format ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_"));

export function planBuild(s: BuildState, tries: number, maxTries = MAX_AUTO_BUILDS): BuildPlan {
  const plan: BuildPlan = { video: null, slides: false, stuck: null };
  const canTry = tries < maxTries;

  // A video kept from before the words changed (its status went back to
  // "none", or its rebuild failed) is not current: it is made again.
  const videoCurrent = s.hasVideo && !STALE.has(String(s.renderStatus ?? ""));
  // Carousels and image posts go out as their images only: no video is made
  // from their slides.
  const videoMissing = !takesSlides(s.format) && !videoCurrent && !s.footage && !IN_PROGRESS.has(String(s.renderStatus ?? ""));
  if (videoMissing) {
    if (!s.hasScript) plan.stuck = "It has no script to read aloud.";
    else if (canTry) plan.video = s.hasVoice ? "video" : "voice";
    else plan.stuck = `Its video could not be made after ${maxTries} tries.`;
  }

  const slidesMissing = takesSlides(s.format) && s.slideCount === 0 && !SLIDES_IN_PROGRESS.has(String(s.slidesStatus ?? ""));
  if (slidesMissing) {
    if (canTry) plan.slides = true;
    else plan.stuck = plan.stuck ?? `Its slide images could not be made after ${maxTries} tries.`;
  }
  return plan;
}

// What a post shows in Needs me: finished, being made, or needing the owner.
export type OutputState = { label: string; ready: boolean; building: boolean };

export function outputState(p: { format: string | null; hasVideo: boolean; renderStatus: string | null; slideCount: number; slidesStatus: string | null; stuck?: string | null }): OutputState {
  const video = p.hasVideo;
  const slides = p.slideCount > 0;
  // A video being made again (the post was changed) is not ready either.
  const videoComing = IN_PROGRESS.has(String(p.renderStatus ?? ""));
  const slidesComing = SLIDES_IN_PROGRESS.has(String(p.slidesStatus ?? ""));
  const parts = [videoComing ? (video ? "new video being made" : "video being made") : video ? "video ready" : "", slidesComing ? (slides ? "new slides being made" : "slides being made") : slides ? "slides ready" : ""].filter(Boolean);
  // A carousel or image post needs its slides; any other post needs its video.
  const needed = takesSlides(p.format) ? slides : video;
  const ready = needed && !videoComing && !slidesComing;
  const building = !ready && (videoComing || slidesComing || !p.stuck);
  return { label: parts.join(", ") || (p.stuck ? "could not be built" : "video starting"), ready, building };
}
