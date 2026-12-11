import type { WatermarkPosition } from "@/lib/brand-kit/overlay";
import type { CoverStyleSpec } from "./cover-style-core";
import type { FacePlace } from "./presenter-core";
import type { SceneVisual } from "./visual-plan";

// The job the render worker claims and executes. It carries asset *ids* (the
// worker downloads them straight from storage through the authenticated /api/render/asset route)
// and a direct upload destination for the finished MP4 — no secrets, no
// provider details. Pure types, shared by the claim route and the worker.

export type RenderJobScene = {
  caption: string;
  // Everything said in this scene, for captions that follow the voice. The
  // caption above is a shortened form. Optional so a worker and server on
  // different versions agree.
  narration?: string;
  seconds: number;
  mediaAssetId: string | null;
  mediaKind: "image" | "video" | null;
  // "contain" shows the whole picture (a slide with words on it), on the
  // brand's background; the default fills the frame.
  fit?: "cover" | "contain";
  // What the scene shows when it has no media of the owner's: an explainer
  // board, or stock footage found with a search phrase.
  visual?: SceneVisual;
};

// How explainer boards are drawn for this post's topic, and whether running
// captions show over whiteboard scenes (see lib/media/video-style).
export type RenderBoardStyle = "whiteboard" | "dark" | "footage";

export type RenderOutputTarget = {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  storage_path: string;
  storage_target_id: string | null;
};

// A job to synthesize a post's voiceover offline with Piper, used only when the
// online engines (Azure, Edge) have already failed. The worker produces an mp3
// and uploads it to `output`; the server then registers it and marks the post
// voiced so it can be rendered.
export type VoiceJob = {
  contentId: string;
  brandId: string;
  language: string;
  script: string;
  // The voice the owner chose in Settings for this post's language. Optional
  // so a worker and server on different versions agree.
  // `cloneAssetId` is the owner's recording, when their own voice was chosen.
  // `fallback` is the voice used when the owner's cloned voice cannot record.
  voice?: { spec: string; lang: string; speed: number; cloneAssetId?: string | null; fallback?: { spec: string; lang: string; speed: number; cloneAssetId?: string | null } | null };
  // The parts read one by one, so each scene's length is known (a carousel
  // is read slide by slide). Without it the worker splits the script itself.
  parts?: string[];
  output: RenderOutputTarget;
};

export type RenderJob = {
  contentId: string;
  brandId: string;
  frame: { width: number; height: number };
  fps: number;
  colors: { background: string; accent: string; text: string };
  headingFont: string;
  audioAssetId: string;
  // Optional background-music asset, mixed low under the narration.
  musicAssetId: string | null;
  // Or the key of a built-in track (public/music/<key>.mp3), used when no
  // asset is set. Optional so a worker and server on different versions agree.
  musicTrack?: string | null;
  // How the brand's visuals should look, added to every AI image request.
  imageStyle?: string | null;
  // The Brand Kit's blocked visual words (see media/visual-rules).
  blockedVisuals?: string[];
  watermark: { assetId: string; position: WatermarkPosition; opacity: number; scale: number; margin: number } | null;
  scenes: RenderJobScene[];
  // Board scenes: handwritten whiteboard (default), dark boards, or none.
  boardStyle?: RenderBoardStyle;
  // Running captions over whiteboard scenes (off by default).
  captionsOnBoards?: boolean;
  // What to do when the free allowance for AI pictures is used up: wait for
  // it to renew, build anyway, or not ask for pictures at all. Optional so a
  // worker and server on different versions agree (absent: build anyway).
  pictures?: "wait" | "optional" | "skip";
  // How many renewals this video has already waited for.
  picturesWaited?: number;
  // The cover: the words drawn on it (none for a carousel, whose first slide
  // is its cover), a small label above them, and where to upload the JPEG.
  // Optional so a worker and server on different versions agree.
  // keys: the names the title is about (Singapore, CPF), coloured on it.
  cover?: { line: string; label: string; keys?: string[]; output: RenderOutputTarget } | null;
  // Where to upload the Instagram Story parts of a vertical video longer than
  // a Story takes (see story-cuts.ts); unused slots cost nothing. Optional so
  // a worker and server on different versions agree.
  story?: { outputs: RenderOutputTarget[] } | null;
  // A long (landscape) video's vertical teaser for Instagram (teaser.ts):
  // its title and where to upload it. Optional for the same reason.
  teaser?: { title: string; output: RenderOutputTarget } | null;
  // The stock clip library (clip-library-core.ts): clips from kept videos to
  // use again, and clips this video must not use (blocked, or in the latest
  // videos).
  clips?: { library: import("./clip-library-core").LibraryClip[]; avoid: string[] } | null;
  // Where to upload the light preview for watching in the app (about 3 MB).
  preview?: RenderOutputTarget | null;
  // Where to upload the identical second copy of the finished video (and of
  // a long video's teaser) in another storage account (mirror-core.ts).
  mirror?: RenderOutputTarget | null;
  teaserMirror?: RenderOutputTarget | null;
  // The owner as presenter (presenter-core.ts): the finished lip-sync, full
  // screen for the hook and in a circle after it. Only given when the voice
  // is the owner's cloned voice and every part is made. Optional so a worker
  // and server on different versions agree.
  presenter?: RenderPresenter | null;
  // A cover that shows the owner (Settings → Presenter, cover-style-core.ts).
  // `spec` is the chosen style; `stillAssetId` is a full picture of the owner
  // and `cutoutAssetId` the owner cut out (a PNG with a clear background),
  // each with where the face is. A job from an older server has only
  // `cutoutAssetId` and is drawn in the old style.
  coverPerson?: RenderCoverPerson | null;
  output: RenderOutputTarget;
};

export type RenderCoverPerson = {
  style?: string;
  spec?: CoverStyleSpec;
  cutoutAssetId: string | null;
  cutoutFace?: FacePlace | null;
  stillAssetId?: string | null;
  stillFace?: FacePlace | null;
};

export type RenderPresenter = {
  // The lip-sync's parts are removed once the video is made.
  lipsyncId: string;
  lookId: string;
  // How long the owner is full screen at the start.
  hookSeconds: number;
  // Where the circle sits after the hook, in pixels of the frame.
  circle: { x: number; y: number; d: number; ring: number };
  // The ring's colour (the brand's accent).
  ring: string;
  // Where boards go so the circle stays clear (presenterBoardArea).
  boardArea: { top: number; bottom: number; left?: number; right?: number };
  // The lip-synced parts, in order: "full" (the whole frame, for the hook)
  // and "circle" (the face only, at the circle's size). Frames [start, end)
  // at fps, counted from the start of the video.
  parts: { kind: "full" | "circle"; assetId: string; fps: number; start: number; end: number }[];
};

// A job to prepare one of the owner's looks (presenter-core.ts): the worker
// downloads the clip, sharpens it to 1080x1920 (and a 16:9 close-up at
// 1920x1080), finds the face in every frame, keeps one calm frame for covers
// (whole, and the owner cut out of it), and uploads each file to its output.
export type PresenterLookJob = {
  brandId: string;
  lookId: string;
  sourceAssetId: string;
  // Soften the background (a clip with something private behind).
  blur: boolean;
  hdOutput: RenderOutputTarget;
  dataOutput: RenderOutputTarget;
  // Optional so a worker and server on different versions agree.
  wideHdOutput?: RenderOutputTarget | null;
  wideDataOutput?: RenderOutputTarget | null;
  cutoutOutput?: RenderOutputTarget | null;
  // The calm frame whole (a JPEG), for covers.
  stillOutput?: RenderOutputTarget | null;
};

// A job to prepare one of the owner's photos for covers (presenter-core.ts):
// the worker downloads the picture, turns it upright, makes it at most 2160
// pixels on its long side (a JPEG), cuts the owner out of it (a PNG), finds
// where the face is in each, and uploads both files to their outputs.
export type PresenterPhotoJob = {
  brandId: string;
  photoId: string;
  sourceAssetId: string;
  stillOutput: RenderOutputTarget;
  cutoutOutput: RenderOutputTarget;
};

// A job to make one part of a video's lip-sync (presenter-lipsync.ts): the
// look's frames [start, end) at fps, lip-synced to the voice, either whole
// ("full", the hook) or cut to the face at circleSize pixels ("circle").
export type PresenterPartJob = {
  lipsyncId: string;
  brandId: string;
  contentId: string;
  part: number;
  kind: "full" | "circle";
  fps: number;
  start: number;
  end: number;
  // The last circle part runs on to the end of the recorded voice.
  last: boolean;
  wide: boolean;
  seconds: number;
  circleSize: number;
  lookId: string;
  // The look's files for this part (the 16:9 close-up for a long video's hook).
  hdAssetId: string;
  dataAssetId: string;
  voiceAssetId: string;
  output: RenderOutputTarget;
};

// A job to draw the slide images of a carousel or image post. The worker draws
// one JPEG per slide and uploads each to the matching entry in `outputs`.
export type SlidesJob = {
  contentId: string;
  brandId: string;
  theme: import("./slides").SlideTheme;
  slides: import("./slides").Slide[];
  watermark: { assetId: string; scale: number; opacity: number } | null;
  outputs: RenderOutputTarget[];
};

// A job to edit the owner's own footage. The worker listens to it, asks the
// app which sentences to keep, and builds the short; footage without speech is
// cut into clips instead, joined into a short montage, and the clips are saved
// to the library.
export type FootageJob = {
  contentId: string;
  brandId: string;
  sourceAssetId: string;
  sourceTitle: string;
  // The brand's main language, as a hint for speech recognition.
  language: string;
  frame: { width: number; height: number };
  fps: number;
  colors: { background: string; accent: string; text: string };
  musicAssetId: string | null;
  musicTrack?: string | null;
  watermark: { assetId: string; position: WatermarkPosition; opacity: number; scale: number; margin: number } | null;
  targetSeconds: number;
  maxSeconds: number;
  // How the owner asked for it to be edited ("auto" lets the worker decide
  // from whether anyone speaks). Optional so a worker and server on different
  // versions agree.
  mode?: "auto" | "narrate" | "talk" | "montage";
  // The voice that reads a narration, as chosen in Settings.
  voice?: VoiceJob["voice"];
  // Where the finished short goes.
  output: RenderOutputTarget;
  // Where clips go when the footage has no speech.
  clipOutputs: RenderOutputTarget[];
};

// A job to cut the Instagram Story parts out of a video already made (made
// before videos carried their parts): the worker downloads it, cuts it where
// its scenes end (`boundaries`, seconds) and uploads the parts to `outputs`.
export type StoryJob = {
  contentId: string;
  videoAssetId: string;
  boundaries: number[];
  outputs: RenderOutputTarget[];
  // A long video's Instagram teaser instead of Story parts.
  teaser?: { title: string; accent: string; output: RenderOutputTarget } | null;
};

