// The owner as the presenter of their own videos. They upload short clips of
// themselves in different outfits ("looks"); the worker prepares each clip
// once (sharpened, cut to 9:16, the face found in every frame), and then lip-
// syncs a look to each video's voice. The video opens with the owner full
// screen for the hook and keeps them in a circle in a corner to the end.
//
// A face must speak in its own voice, so a presenter video is always read in
// the owner's cloned voice, made from a recording they upload. Their voice can
// also read every other English video, if they choose.
//
// The settings live in the Brand Kit's identity document (no extra table).
// Everything here is pure, so the rules are tested directly and shared by the
// app, its routes and the worker.

import { voiceLanguage } from "./builtin-voices";

// Which videos show the owner: every short vertical video, or only the posts
// the owner switches on one by one.
export const PRESENTER_SCOPES = ["shorts", "chosen"] as const;
export type PresenterScope = (typeof PRESENTER_SCOPES)[number];

// Where the owner's cloned voice is used: only in presenter videos, or in
// every English video (long ones too).
export const PRESENTER_VOICE_SCOPES = ["presenter", "all"] as const;
export type PresenterVoiceScope = (typeof PRESENTER_VOICE_SCOPES)[number];

// Where the circle sits after the hook. "Lower" is just above the captions,
// clear of the buttons the apps draw at the bottom of the screen.
export const PRESENTER_CORNERS = ["top_left", "top_right", "lower_left", "lower_right"] as const;
export type PresenterCorner = (typeof PRESENTER_CORNERS)[number];

export type LookStatus = "waiting" | "preparing" | "ready" | "failed";

export type PresenterLook = {
  // The uploaded clip (a media asset id); one look per clip.
  id: string;
  // What the owner wears in it, e.g. "Navy shirt".
  label: string;
  // Soften the background (for a clip with something private behind).
  blur: boolean;
  status: LookStatus;
  // Made by the worker: the sharp 1080x1920 clip and the face data.
  hdAssetId: string | null;
  dataAssetId: string | null;
  error: string | null;
  // When a worker took it on, how many times, and when it was finished.
  claimedAt: string | null;
  tries: number;
  preparedAt: string | null;
  // When a video last used it, so the outfits take turns.
  lastUsedAt: string | null;
  // Left out of the rotation by the owner (kept, not deleted).
  paused: boolean;
};

export type PresenterSettings = {
  enabled: boolean;
  // The owner's word that the clips and the recording are of them.
  consent: boolean;
  scope: PresenterScope;
  voiceScope: PresenterVoiceScope;
  // The recording the cloned voice is made from (an audio media asset).
  voiceAssetId: string | null;
  corner: PresenterCorner;
  looks: PresenterLook[];
};

// A post's own choice: shown or not, whatever the settings say; null follows them.
export type PresenterChoice = "on" | "off" | null;

export const MAX_LOOKS = 12;
export const LOOK_LABEL_MAX = 40;
// A look a worker took on but never finished is offered again after this long
// (a preparation takes about 40 minutes), at most this many times.
export const LOOK_STUCK_MINUTES = 180;
export const LOOK_MAX_TRIES = 3;
// The voice engine that records in the owner's cloned voice.
export const CLONE_VOICE_SPEC = "clone:own";
// The voiceover file of a post read in the cloned voice carries this tag, so
// the video is only given the presenter when the voice is really the owner's.
export const CLONED_VOICE_TAG = "cloned-voice";
// The worker's files for a look carry this tag: never picked as a scene picture.
export const PRESENTER_TAG = "presenter";
// The finished video records which look it used.
export const lookTag = (lookId: string) => `look:${lookId}`;

export const DEFAULT_PRESENTER: PresenterSettings = {
  enabled: false,
  consent: false,
  scope: "shorts",
  voiceScope: "presenter",
  voiceAssetId: null,
  corner: "top_left",
  looks: [],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);
const when = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (typeof v === "string" && (options as readonly string[]).includes(v) ? (v as T) : fallback);

export function cleanLabel(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, LOOK_LABEL_MAX) : "";
}

function parseLook(raw: unknown): PresenterLook | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = uuid(r.id);
  if (!id) return null;
  const hdAssetId = uuid(r.hdAssetId);
  const dataAssetId = uuid(r.dataAssetId);
  let status = oneOf<LookStatus>(r.status, ["waiting", "preparing", "ready", "failed"], "waiting");
  // "Ready" needs both of the worker's files.
  if (status === "ready" && (!hdAssetId || !dataAssetId)) status = "waiting";
  return {
    id,
    label: cleanLabel(r.label) || "Look",
    blur: r.blur === true,
    status,
    hdAssetId,
    dataAssetId,
    error: typeof r.error === "string" && r.error.trim() ? r.error.trim().slice(0, 300) : null,
    claimedAt: when(r.claimedAt),
    tries: Number.isInteger(r.tries) && (r.tries as number) > 0 ? Math.min(99, r.tries as number) : 0,
    preparedAt: when(r.preparedAt),
    lastUsedAt: when(r.lastUsedAt),
    paused: r.paused === true,
  };
}

export function parsePresenter(raw: unknown): PresenterSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_PRESENTER;
  const r = raw as Record<string, unknown>;
  const looks: PresenterLook[] = [];
  for (const item of Array.isArray(r.looks) ? r.looks : []) {
    const look = parseLook(item);
    if (look && !looks.some((l) => l.id === look.id)) looks.push(look);
    if (looks.length >= MAX_LOOKS) break;
  }
  return {
    enabled: r.enabled === true,
    consent: r.consent === true,
    scope: oneOf(r.scope, PRESENTER_SCOPES, DEFAULT_PRESENTER.scope),
    voiceScope: oneOf(r.voiceScope, PRESENTER_VOICE_SCOPES, DEFAULT_PRESENTER.voiceScope),
    voiceAssetId: uuid(r.voiceAssetId),
    corner: oneOf(r.corner, PRESENTER_CORNERS, DEFAULT_PRESENTER.corner),
    looks,
  };
}

export const parseChoice = (v: unknown): PresenterChoice => (v === "on" || v === "off" ? v : null);

// ------------------------------------------------------------------ rules

export const readyLooks = (p: PresenterSettings): PresenterLook[] => p.looks.filter((l) => l.status === "ready" && !l.paused && l.hdAssetId && l.dataAssetId);

// The feature is on and has what it needs: the owner's word, a recording and
// at least one prepared look.
export const presenterReady = (p: PresenterSettings): boolean => p.enabled && p.consent && Boolean(p.voiceAssetId) && readyLooks(p).length > 0;

// The cloned voice is English only for now.
const english = (language: string | null | undefined) => voiceLanguage(language ?? "English") === "English" && !/hinglish/i.test(language ?? "");

export type PresenterPost = { format: string | null | undefined; language: string | null | undefined; choice?: PresenterChoice };

// Does this post's video show the owner? Short vertical videos in English,
// as the settings or the post's own choice say.
export function showsPresenter(p: PresenterSettings, post: PresenterPost): boolean {
  if (!presenterReady(p)) return false;
  if ((post.format ?? "short_video") !== "short_video") return false;
  if (!english(post.language)) return false;
  if (post.choice === "off") return false;
  if (post.choice === "on") return true;
  return p.scope === "shorts";
}

// Is this post read in the owner's cloned voice? Always when it shows the
// owner; also every other English video when the owner chose that.
export function usesClonedVoice(p: PresenterSettings, post: PresenterPost): boolean {
  if (!p.enabled || !p.consent || !p.voiceAssetId) return false;
  if (!english(post.language)) return false;
  if (showsPresenter(p, post)) return true;
  const format = post.format ?? "short_video";
  return p.voiceScope === "all" && (format === "short_video" || format === "long_video");
}

// The next look to use: the one used longest ago (never used first, in the
// owner's order), so the same outfit does not appear twice in a row.
export function pickLook(p: PresenterSettings): PresenterLook | null {
  const ready = readyLooks(p);
  if (ready.length === 0) return null;
  const order = new Map(p.looks.map((l, i) => [l.id, i]));
  return [...ready].sort((a, b) => {
    const ta = a.lastUsedAt ? Date.parse(a.lastUsedAt) : -Infinity;
    const tb = b.lastUsedAt ? Date.parse(b.lastUsedAt) : -Infinity;
    return ta === tb ? (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) : ta - tb;
  })[0];
}

// The next look a worker should prepare: one waiting, or one a worker took
// on long ago and never finished (a run cut short), a few times at most.
export function nextLookToPrepare(p: PresenterSettings, now: Date = new Date()): PresenterLook | null {
  if (!p.enabled || !p.consent) return null;
  const stuckBefore = now.getTime() - LOOK_STUCK_MINUTES * 60_000;
  return (
    p.looks.find((l) => !l.paused && l.status === "waiting" && l.tries < LOOK_MAX_TRIES) ??
    p.looks.find((l) => !l.paused && l.status === "preparing" && l.tries < LOOK_MAX_TRIES && (!l.claimedAt || Date.parse(l.claimedAt) < stuckBefore)) ??
    null
  );
}

export const lookWaiting = (p: PresenterSettings, now: Date = new Date()): boolean => nextLookToPrepare(p, now) !== null;

// ------------------------------------------------------------------ changes

export function withLookChange(p: PresenterSettings, id: string, change: Partial<PresenterLook>): PresenterSettings {
  return { ...p, looks: p.looks.map((l) => (l.id === id ? { ...l, ...change, id: l.id } : l)) };
}

export function addLook(p: PresenterSettings, look: { id: string; label: string; blur: boolean }): PresenterSettings {
  const id = uuid(look.id);
  if (!id || p.looks.some((l) => l.id === id) || p.looks.length >= MAX_LOOKS) return p;
  const fresh: PresenterLook = { id, label: cleanLabel(look.label) || "Look", blur: look.blur, status: "waiting", hdAssetId: null, dataAssetId: null, error: null, claimedAt: null, tries: 0, preparedAt: null, lastUsedAt: null, paused: false };
  return { ...p, looks: [...p.looks, fresh] };
}

export const removeLook = (p: PresenterSettings, id: string): PresenterSettings => ({ ...p, looks: p.looks.filter((l) => l.id !== id) });

// Prepared again from the clip (for instance after a failure or a new version).
export const redoLook = (p: PresenterSettings, id: string): PresenterSettings => withLookChange(p, id, { status: "waiting", tries: 0, error: null, claimedAt: null });

// ------------------------------------------------------------------ layout

export type CircleLayout = { x: number; y: number; d: number; ring: number };

// Where the circle goes in a vertical frame. Top corners sit below the apps'
// own header; lower corners just above the running captions (which start at
// about 59% of the height and may take two lines). A brand watermark in the
// same top corner moves the circle to the other side.
export function circleLayout(frame: { width: number; height: number }, corner: PresenterCorner, watermark?: string | null): CircleLayout {
  const { width: W, height: H } = frame;
  const d = Math.round((W * 0.34) / 2) * 2;
  const ring = Math.max(4, Math.round(W * 0.006));
  const margin = Math.round(W * 0.05);
  let place = corner;
  if (watermark === "top_left" && place === "top_left") place = "top_right";
  else if (watermark === "top_right" && place === "top_right") place = "top_left";
  const left = place === "top_left" || place === "lower_left";
  const top = place === "top_left" || place === "top_right";
  const x = left ? margin : W - margin - d;
  const y = top ? Math.round(H * 0.12) : Math.round(H * 0.585) - d;
  return { x, y, d, ring };
}

// How long the owner is full screen: the opening scene (the hook). A very
// short opening takes the next scene too, and it never runs past 8 seconds.
export const HOOK_MAX_SECONDS = 8;
export function hookSeconds(sceneSeconds: number[]): number {
  const first = sceneSeconds[0] ?? 0;
  if (first <= 0) return 0;
  let end = first;
  if (end < 2 && sceneSeconds.length > 2 && end + sceneSeconds[1] <= HOOK_MAX_SECONDS) end += sceneSeconds[1];
  return Math.round(Math.min(end, HOOK_MAX_SECONDS) * 1000) / 1000;
}

// A short note for the owner on why a post has no presenter (or null when it has one).
export function presenterNote(p: PresenterSettings, post: PresenterPost): string | null {
  if (!p.enabled) return null;
  if (!p.consent) return "the presenter needs your confirmation in Settings";
  if (!p.voiceAssetId) return "the presenter needs a recording of your voice in Settings";
  if (readyLooks(p).length === 0) return "no look is ready yet";
  if ((post.format ?? "short_video") !== "short_video") return "the presenter appears in short videos only";
  if (!english(post.language)) return "the cloned voice is English only for now";
  if (post.choice === "off") return "switched off for this post";
  if (p.scope === "chosen" && post.choice !== "on") return "not switched on for this post";
  return null;
}
