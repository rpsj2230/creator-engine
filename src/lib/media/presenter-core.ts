// The owner as the presenter of their own videos. They upload short clips of
// themselves in different outfits ("looks"); the presenter workflow prepares
// each clip once (sharpened, cut to 9:16 and to 16:9, the face found in every
// frame, and a cut-out of the owner for covers), and then lip-syncs a look to
// each video's voice, split into parts that run side by side. The video opens
// with the owner full screen for the hook (3 to 5 seconds in a short, 1 to 2
// minutes in a long video) and keeps them in a circle in a corner to the end.
//
// A face must speak in its own voice, so a presenter video is always read in
// the owner's cloned voice, made from a recording they upload. Their voice can
// also read every other English video, if they choose.
//
// The settings live in the Brand Kit's identity document (no extra table).
// Everything here is pure, so the rules are tested directly and shared by the
// app, its routes and the worker.

import { LANDSCAPE_BOARD_AREA, PRESENTER_BOARD_AREA } from "./boards";
import { voiceLanguage } from "./builtin-voices";

// Which videos show the owner: every video (short and long), short videos
// only, or only the posts the owner switches on one by one.
export const PRESENTER_SCOPES = ["all", "shorts", "chosen"] as const;
export type PresenterScope = (typeof PRESENTER_SCOPES)[number];

// Where the owner's cloned voice is used: only in presenter videos, or in
// every English video (long ones too).
export const PRESENTER_VOICE_SCOPES = ["presenter", "all"] as const;
export type PresenterVoiceScope = (typeof PRESENTER_VOICE_SCOPES)[number];

// Where the circle sits after the hook. "Lower" is below the captions, its
// foot just above the account name and caption the apps print at the bottom.
export const PRESENTER_CORNERS = ["lower_left", "lower_right"] as const;
export type PresenterCorner = (typeof PRESENTER_CORNERS)[number];

// How many covers show the owner, in percent (a stable choice per post, so
// the mix holds): 80 by default, the owner's choice on 11 December 2026; the
// rest keep the usual cover (the words over the video's first picture).
// Before then the setting was "half", "all" or "none" (the app was paused, so
// "half" was only ever the default and now reads as the new default).
export const COVER_SHARE_DEFAULT = 80;
export const COVER_SHARE_STEPS = [0, 20, 50, 80, 100] as const;
const LEGACY_COVERS: Record<string, number> = { all: 100, none: 0, half: COVER_SHARE_DEFAULT };

// Where the owner's face is in a picture of them, for placing it on a cover:
// the middle of the face (x: the bridge of the nose; y: midway between the
// brows and the chin), its height (brows to chin), as shares of the
// picture's width and height, and the picture's size in pixels. On a cut-out,
// cutLeft and cutRight say the body runs off that side (the frame cut it
// there), so a cover keeps that side on or past its own edge; its bottom is
// always such a cut.
export type FacePlace = { x: number; y: number; size: number; width: number; height: number; cutLeft?: boolean; cutRight?: boolean };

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
  // The same for a 16:9 close-up (1920x1080), for long videos' hooks.
  wideHdAssetId: string | null;
  wideDataAssetId: string | null;
  // The owner cut out from one frame (a PNG with a clear background), for covers.
  cutoutAssetId: string | null;
  // Covers: that calm frame whole (a JPEG), and where the face is in it and
  // in the cut-out. Looks prepared before 11 December 2026 have none of these
  // and serve only the cut-out styles until prepared again.
  stillAssetId: string | null;
  stillFace: FacePlace | null;
  cutoutFace: FacePlace | null;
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

// A photo of the owner for covers (a picture in the Media library), prepared
// once by the presenter worker: the photo itself (turned upright, at most
// 2160 pixels on its long side), the owner cut out of it, and where the face is.
export type PresenterPhoto = {
  id: string;
  label: string;
  status: LookStatus;
  stillAssetId: string | null;
  stillFace: FacePlace | null;
  cutoutAssetId: string | null;
  cutoutFace: FacePlace | null;
  error: string | null;
  claimedAt: string | null;
  tries: number;
  preparedAt: string | null;
  // When a cover last used it, so the photos take turns.
  lastUsedAt: string | null;
  paused: boolean;
};

// A cover style the owner added (Settings → Presenter → Cover styles): a
// name and the parts it is made of (cover-style-core.ts).
export type CustomCoverStyle = { id: string; name: string; spec: Record<string, unknown> };

// Which cover each post got: the style and the picture of the owner, so the
// styles and pictures take turns, a campaign keeps its style, and a post
// made again keeps its cover. The newest first, COVER_HISTORY_MAX at most.
export type CoverRecord = { contentId: string; campaignId: string | null; style: string; source: string | null; at: string };

export type PresenterSettings = {
  enabled: boolean;
  // The owner's word that the clips and the recording are of them.
  consent: boolean;
  scope: PresenterScope;
  voiceScope: PresenterVoiceScope;
  // The recording the cloned voice is made from (an audio media asset).
  voiceAssetId: string | null;
  corner: PresenterCorner;
  // Of every hundred covers of presenter videos, how many show the owner.
  coverShare: number;
  // Cover styles switched off (built-in keys or custom ids).
  coverStylesOff: string[];
  customStyles: CustomCoverStyle[];
  // The style the owner chose for a campaign (campaign id → style); a
  // campaign without one gets the next style in turn, kept by all its posts.
  campaignStyles: Record<string, string>;
  coverHistory: CoverRecord[];
  looks: PresenterLook[];
  photos: PresenterPhoto[];
};

// A post's own choice: shown or not, whatever the settings say; null follows them.
export type PresenterChoice = "on" | "off" | null;

export const MAX_LOOKS = 12;
export const MAX_PHOTOS = 24;
export const MAX_CUSTOM_STYLES = 20;
export const COVER_HISTORY_MAX = 40;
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
  scope: "all",
  voiceScope: "all",
  voiceAssetId: null,
  corner: "lower_left",
  coverShare: COVER_SHARE_DEFAULT,
  coverStylesOff: [],
  customStyles: [],
  campaignStyles: {},
  coverHistory: [],
  looks: [],
  photos: [],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);
const when = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (typeof v === "string" && (options as readonly string[]).includes(v) ? (v as T) : fallback);

export function cleanLabel(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, LOOK_LABEL_MAX) : "";
}

const share = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);
export function parseFace(raw: unknown): FacePlace | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const x = share(r.x);
  const y = share(r.y);
  const size = share(r.size);
  const width = Number(r.width);
  const height = Number(r.height);
  if (x === null || y === null || size === null || !(size > 0.02)) return null;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 10000 || height > 10000) return null;
  const place: FacePlace = { x, y, size, width, height };
  if (r.cutLeft === true) place.cutLeft = true;
  if (r.cutRight === true) place.cutRight = true;
  return place;
}

// A style key or custom id: letters, digits and dashes.
const STYLE_KEY = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const styleKey = (v: unknown): string | null => (typeof v === "string" && STYLE_KEY.test(v) ? v : null);

function parseHistory(raw: unknown): CoverRecord[] {
  const out: CoverRecord[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const contentId = uuid(r.contentId);
    const style = styleKey(r.style);
    const at = when(r.at);
    if (!contentId || !style || !at || out.some((h) => h.contentId === contentId)) continue;
    const source = typeof r.source === "string" && /^(look|photo):[0-9a-f-]{36}$/i.test(r.source) ? r.source.toLowerCase() : null;
    out.push({ contentId, campaignId: uuid(r.campaignId), style, source, at });
    if (out.length >= COVER_HISTORY_MAX) break;
  }
  return out;
}

function parsePhoto(raw: unknown): PresenterPhoto | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = uuid(r.id);
  if (!id) return null;
  const stillAssetId = uuid(r.stillAssetId);
  const stillFace = parseFace(r.stillFace);
  let status = oneOf<LookStatus>(r.status, ["waiting", "preparing", "ready", "failed"], "waiting");
  // "Ready" needs the photo and where the face is in it.
  if (status === "ready" && (!stillAssetId || !stillFace)) status = "waiting";
  const cutoutAssetId = uuid(r.cutoutAssetId);
  const cutoutFace = parseFace(r.cutoutFace);
  return {
    id,
    label: cleanLabel(r.label) || "Photo",
    status,
    stillAssetId,
    stillFace,
    cutoutAssetId: cutoutAssetId && cutoutFace ? cutoutAssetId : null,
    cutoutFace: cutoutAssetId && cutoutFace ? cutoutFace : null,
    error: typeof r.error === "string" && r.error.trim() ? r.error.trim().slice(0, 300) : null,
    claimedAt: when(r.claimedAt),
    tries: Number.isInteger(r.tries) && (r.tries as number) > 0 ? Math.min(99, r.tries as number) : 0,
    preparedAt: when(r.preparedAt),
    lastUsedAt: when(r.lastUsedAt),
    paused: r.paused === true,
  };
}

function parseLook(raw: unknown): PresenterLook | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = uuid(r.id);
  if (!id) return null;
  const hdAssetId = uuid(r.hdAssetId);
  const dataAssetId = uuid(r.dataAssetId);
  const wideHdAssetId = uuid(r.wideHdAssetId);
  const wideDataAssetId = uuid(r.wideDataAssetId);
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
    // Both files of the 16:9 close-up, or neither.
    wideHdAssetId: wideHdAssetId && wideDataAssetId ? wideHdAssetId : null,
    wideDataAssetId: wideHdAssetId && wideDataAssetId ? wideDataAssetId : null,
    cutoutAssetId: uuid(r.cutoutAssetId),
    // The whole frame needs its face's place to be of use; so does the cut-out
    // for the new styles (without it, it is centred as before).
    stillAssetId: uuid(r.stillAssetId) && parseFace(r.stillFace) ? uuid(r.stillAssetId) : null,
    stillFace: uuid(r.stillAssetId) ? parseFace(r.stillFace) : null,
    cutoutFace: uuid(r.cutoutAssetId) ? parseFace(r.cutoutFace) : null,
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
  const photos: PresenterPhoto[] = [];
  for (const item of Array.isArray(r.photos) ? r.photos : []) {
    const photo = parsePhoto(item);
    if (photo && !photos.some((x) => x.id === photo.id)) photos.push(photo);
    if (photos.length >= MAX_PHOTOS) break;
  }
  const rawShare = Number.isFinite(r.coverShare) ? Math.round(r.coverShare as number) : typeof r.covers === "string" && r.covers in LEGACY_COVERS ? LEGACY_COVERS[r.covers] : COVER_SHARE_DEFAULT;
  const customStyles: CustomCoverStyle[] = [];
  for (const item of Array.isArray(r.customStyles) ? r.customStyles : []) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const id = styleKey(c.id);
    const name = cleanLabel(c.name);
    if (!id || !id.startsWith("c-") || !name || !c.spec || typeof c.spec !== "object" || Array.isArray(c.spec) || customStyles.some((x) => x.id === id)) continue;
    customStyles.push({ id, name, spec: c.spec as Record<string, unknown> });
    if (customStyles.length >= MAX_CUSTOM_STYLES) break;
  }
  const campaignStyles: Record<string, string> = {};
  if (r.campaignStyles && typeof r.campaignStyles === "object" && !Array.isArray(r.campaignStyles)) {
    for (const [k, v] of Object.entries(r.campaignStyles as Record<string, unknown>)) {
      const id = uuid(k);
      const style = styleKey(v);
      if (id && style) campaignStyles[id] = style;
    }
  }
  return {
    enabled: r.enabled === true,
    consent: r.consent === true,
    scope: oneOf(r.scope, PRESENTER_SCOPES, DEFAULT_PRESENTER.scope),
    voiceScope: oneOf(r.voiceScope, PRESENTER_VOICE_SCOPES, DEFAULT_PRESENTER.voiceScope),
    voiceAssetId: uuid(r.voiceAssetId),
    corner: oneOf(r.corner, PRESENTER_CORNERS, DEFAULT_PRESENTER.corner),
    coverShare: Math.min(100, Math.max(0, rawShare)),
    coverStylesOff: (Array.isArray(r.coverStylesOff) ? r.coverStylesOff : []).map(styleKey).filter((k): k is string => Boolean(k)).slice(0, 60),
    customStyles,
    campaignStyles,
    coverHistory: parseHistory(r.coverHistory),
    looks,
    photos,
  };
}

export const parseChoice = (v: unknown): PresenterChoice => (v === "on" || v === "off" ? v : null);

// ------------------------------------------------------------------ rules

// Looks ready for videos. A long (landscape) video needs the look's 16:9
// close-up too; a look prepared before there was one serves short videos only.
export const readyLooks = (p: PresenterSettings, opts: { wide?: boolean } = {}): PresenterLook[] =>
  p.looks.filter((l) => l.status === "ready" && !l.paused && l.hdAssetId && l.dataAssetId && (!opts.wide || (l.wideHdAssetId && l.wideDataAssetId)));

// The feature is on and has what it needs: the owner's word, a recording and
// at least one prepared look.
export const presenterReady = (p: PresenterSettings): boolean => p.enabled && p.consent && Boolean(p.voiceAssetId) && readyLooks(p).length > 0;

// The cloned voice is English only for now.
const english = (language: string | null | undefined) => voiceLanguage(language ?? "English") === "English" && !/hinglish/i.test(language ?? "");

// The video formats the owner can present: Shorts and Reels, and long videos.
const PRESENTED_FORMATS = ["short_video", "long_video"];
const formatOf = (post: PresenterPost) => post.format ?? "short_video";
const isLong = (post: PresenterPost) => formatOf(post) === "long_video";

export type PresenterPost = { format: string | null | undefined; language: string | null | undefined; choice?: PresenterChoice };

// Does this post's video show the owner? English short and long videos, as
// the settings or the post's own choice say.
export function showsPresenter(p: PresenterSettings, post: PresenterPost): boolean {
  if (!presenterReady(p)) return false;
  if (!PRESENTED_FORMATS.includes(formatOf(post))) return false;
  if (isLong(post) && readyLooks(p, { wide: true }).length === 0) return false;
  if (!english(post.language)) return false;
  if (post.choice === "off") return false;
  if (post.choice === "on") return true;
  if (p.scope === "all") return true;
  return p.scope === "shorts" && !isLong(post);
}

// Is this post read in the owner's cloned voice? Always when it shows the
// owner; also every other English video when the owner chose that.
export function usesClonedVoice(p: PresenterSettings, post: PresenterPost): boolean {
  if (!p.enabled || !p.consent || !p.voiceAssetId) return false;
  if (!english(post.language)) return false;
  if (showsPresenter(p, post)) return true;
  return p.voiceScope === "all" && PRESENTED_FORMATS.includes(formatOf(post));
}

// The next look to use: the one used longest ago (never used first, in the
// owner's order), so the same outfit does not appear twice in a row.
export function pickLook(p: PresenterSettings, opts: { wide?: boolean } = {}): PresenterLook | null {
  const ready = readyLooks(p, opts);
  if (ready.length === 0) return null;
  const order = new Map(p.looks.map((l, i) => [l.id, i]));
  return [...ready].sort((a, b) => {
    const ta = a.lastUsedAt ? Date.parse(a.lastUsedAt) : -Infinity;
    const tb = b.lastUsedAt ? Date.parse(b.lastUsedAt) : -Infinity;
    return ta === tb ? (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) : ta - tb;
  })[0];
}

// A number from 0 to 99 that a post always gets (from its id).
export function postPercentile(contentId: string): number {
  let h = 2166136261;
  for (const ch of contentId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 100;
}

// Does this post's cover show the owner? coverShare of every hundred covers
// (80 by default), decided by the post's id, so the same post always gets the
// same kind of cover; `hasPicture` says a prepared picture of the owner is
// there to show. Only a video voiced in the owner's cloned voice qualifies: a
// video made before the presenter keeps its narrator and, if it is ever made
// again, its usual cover too (the owner's decision, 9 December 2026). "Do not
// show me" on the post covers the cover.
export function coverShowsOwner(p: PresenterSettings, contentId: string, hasPicture: boolean, post: { ownersVoice: boolean; choice: PresenterChoice }): boolean {
  if (!p.enabled || !p.consent || !hasPicture) return false;
  if (!post.ownersVoice || post.choice === "off") return false;
  return postPercentile(contentId) < p.coverShare;
}

// Photos ready for covers.
export const readyPhotos = (p: PresenterSettings): PresenterPhoto[] => p.photos.filter((x) => x.status === "ready" && !x.paused && x.stillAssetId && x.stillFace);

// The next photo a worker should prepare (as nextLookToPrepare, for looks).
export function nextPhotoToPrepare(p: PresenterSettings, now: Date = new Date()): PresenterPhoto | null {
  if (!p.enabled || !p.consent) return null;
  const stuckBefore = now.getTime() - LOOK_STUCK_MINUTES * 60_000;
  return (
    p.photos.find((x) => !x.paused && x.status === "waiting" && x.tries < LOOK_MAX_TRIES) ??
    p.photos.find((x) => !x.paused && x.status === "preparing" && x.tries < LOOK_MAX_TRIES && (!x.claimedAt || Date.parse(x.claimedAt) < stuckBefore)) ??
    null
  );
}

export const photoWaiting = (p: PresenterSettings, now: Date = new Date()): boolean => nextPhotoToPrepare(p, now) !== null;

// How many presenter jobs the looks and photos waiting would keep busy: one
// per look (about an hour and a quarter each), so they are prepared side by
// side, and one for all the photos (a minute or two each).
export function prepareJobs(p: PresenterSettings, now: Date = new Date()): number {
  if (!p.enabled || !p.consent) return 0;
  const stuckBefore = now.getTime() - LOOK_STUCK_MINUTES * 60_000;
  const open = (x: { paused: boolean; status: string; tries: number; claimedAt: string | null }) =>
    !x.paused && x.tries < LOOK_MAX_TRIES && (x.status === "waiting" || (x.status === "preparing" && (!x.claimedAt || Date.parse(x.claimedAt) < stuckBefore)));
  return p.looks.filter(open).length + (p.photos.some(open) ? 1 : 0);
}

export function withPhotoChange(p: PresenterSettings, id: string, change: Partial<PresenterPhoto>): PresenterSettings {
  return { ...p, photos: p.photos.map((x) => (x.id === id ? { ...x, ...change, id: x.id } : x)) };
}

export function addPhoto(p: PresenterSettings, photo: { id: string; label?: string }): PresenterSettings {
  const id = uuid(photo.id);
  if (!id || p.photos.some((x) => x.id === id) || p.photos.length >= MAX_PHOTOS) return p;
  const fresh: PresenterPhoto = { id, label: cleanLabel(photo.label) || "Photo", status: "waiting", stillAssetId: null, stillFace: null, cutoutAssetId: null, cutoutFace: null, error: null, claimedAt: null, tries: 0, preparedAt: null, lastUsedAt: null, paused: false };
  return { ...p, photos: [...p.photos, fresh] };
}

export const removePhoto = (p: PresenterSettings, id: string): PresenterSettings => ({ ...p, photos: p.photos.filter((x) => x.id !== id) });

export const redoPhoto = (p: PresenterSettings, id: string): PresenterSettings => withPhotoChange(p, id, { status: "waiting", tries: 0, error: null, claimedAt: null });

// Records which cover a post got (newest first; a post appears once).
export function withCoverRecord(p: PresenterSettings, record: CoverRecord): PresenterSettings {
  const rest = p.coverHistory.filter((h) => h.contentId !== record.contentId);
  return { ...p, coverHistory: [record, ...rest].slice(0, COVER_HISTORY_MAX) };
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
  const fresh: PresenterLook = { id, label: cleanLabel(look.label) || "Look", blur: look.blur, status: "waiting", hdAssetId: null, dataAssetId: null, wideHdAssetId: null, wideDataAssetId: null, cutoutAssetId: null, stillAssetId: null, stillFace: null, cutoutFace: null, error: null, claimedAt: null, tries: 0, preparedAt: null, lastUsedAt: null, paused: false };
  return { ...p, looks: [...p.looks, fresh] };
}

export const removeLook = (p: PresenterSettings, id: string): PresenterSettings => ({ ...p, looks: p.looks.filter((l) => l.id !== id) });

// Prepared again from the clip (for instance after a failure or a new version).
export const redoLook = (p: PresenterSettings, id: string): PresenterSettings => withLookChange(p, id, { status: "waiting", tries: 0, error: null, claimedAt: null });

// ------------------------------------------------------------------ layout

export type CircleLayout = { x: number; y: number; d: number; ring: number };
type Frame = { width: number; height: number };

// Where the circle goes. In a vertical frame: in a lower corner, below the
// board (PRESENTER_BOARD_AREA) and the running captions, which move up under
// the board in presenter videos (CAPTION_LAYOUT.presenterBottom); its foot
// stays at 81% of the height, above the account name and caption Instagram,
// Facebook and YouTube print at the bottom (the owner's choice, 10 December
// 2026, kept on 11 December after comparing it with the bottom-left corner,
// where that text would cover the circle in the feed). In a landscape frame: in its own column beside the board
// (presenterBoardArea), its foot just above the captions. The left is the
// default: Instagram and Facebook lay their buttons down the right-hand side.
export const PRESENTER_CIRCLE_FOOT = 0.81;
export function circleLayout(frame: Frame, corner: PresenterCorner): CircleLayout {
  const { width: W, height: H } = frame;
  if (W > H) {
    const d = Math.round((H * 0.26) / 2) * 2;
    const ring = Math.max(4, Math.round(H * 0.006));
    const margin = Math.round(W * 0.025);
    const x = corner === "lower_right" ? W - margin - d : margin;
    return { x, y: Math.round(H * 0.82) - d, d, ring };
  }
  const d = Math.round((W * 0.3) / 2) * 2;
  const ring = Math.max(4, Math.round(W * 0.006));
  const margin = Math.round(W * 0.05);
  const x = corner === "lower_right" ? W - margin - d : margin;
  const y = Math.round(H * PRESENTER_CIRCLE_FOOT) - d;
  return { x, y, d, ring };
}

// Where boards are drawn in a presenter video. Vertical: higher and smaller
// (above the circle). Landscape: the usual height, in the part of the width
// the circle leaves free (shares of the width, from the left).
export function presenterBoardArea(frame: Frame, corner: PresenterCorner): { top: number; bottom: number; left?: number; right?: number } {
  if (frame.width <= frame.height) return PRESENTER_BOARD_AREA;
  return corner === "lower_right" ? { ...LANDSCAPE_BOARD_AREA, left: 0, right: 0.8 } : { ...LANDSCAPE_BOARD_AREA, left: 0.2, right: 1 };
}

// How long the owner is full screen at the start: 3 to 5 seconds in a short
// video, 1 to 2 minutes in a long one. It ends where a scene ends (a sentence,
// or in a long video preferably a new chapter), as near the middle of that
// span as the scenes allow; if no scene ends inside it, at its nearer edge.
export const SHORT_HOOK = { min: 3, max: 5 } as const;
export const LONG_HOOK = { min: 60, max: 120 } as const;
export function hookSeconds(sceneSeconds: number[], opts: { long?: boolean; chapters?: boolean[] } = {}): number {
  const span = opts.long ? LONG_HOOK : SHORT_HOOK;
  const total = sceneSeconds.reduce((sum, s) => sum + Math.max(0, s), 0);
  if (!(sceneSeconds[0] > 0) || total <= 0) return 0;
  // Where each scene after the first begins, and whether it opens a chapter.
  const ends: { at: number; chapter: boolean }[] = [];
  let at = 0;
  for (let i = 0; i < sceneSeconds.length - 1; i++) {
    at += Math.max(0, sceneSeconds[i]);
    ends.push({ at, chapter: Boolean(opts.chapters?.[i + 1]) });
  }
  const inside = ends.filter((e) => e.at >= span.min - 1e-6 && e.at <= span.max + 1e-6);
  const mid = (span.min + span.max) / 2;
  const nearest = (list: { at: number }[]) => list.reduce((best, e) => (Math.abs(e.at - mid) < Math.abs(best.at - mid) ? e : best)).at;
  let end: number;
  const chapters = inside.filter((e) => e.chapter);
  if (chapters.length > 0) end = chapters[0].at;
  else if (inside.length > 0) end = nearest(inside);
  else end = ends.length > 0 ? Math.min(span.max, Math.max(span.min, nearest(ends))) : span.max;
  // Some of the video is always left for the circle.
  end = Math.min(end, total * (opts.long ? 0.5 : 0.6));
  return Math.round(Math.max(0, end) * 1000) / 1000;
}

// ------------------------------------------------------------------ lip-sync plan

// The look's frames run at 30 a second. The full-screen part is made at the
// same rate; the circle, small in a corner, at 25 (a sixth less work).
export const LOOK_FPS = 30;
export const LIPSYNC_FPS = { full: 30, circle: 25 } as const;
// The full-screen part runs on past the hook while it dissolves into the video.
export const FULL_TAIL_SECONDS = 0.5;
// A full-screen frame is about half as much work again as a circle frame: it
// is sharpened and written at full size (about 3.8 seconds a frame on the
// runner's CPU, against 2.6 for the circle; measured 10 December 2026).
export const FULL_FRAME_WORK = 1.5;
// The work of `frames` of a kind, counted in circle frames.
export const partWork = (kind: LipsyncKind, frames: number): number => Math.max(0, frames) * (kind === "full" ? FULL_FRAME_WORK : 1);
// A part is at most this many circle frames' work (about 45 minutes)...
export const PART_FRAMES = 900;
// ...and at least this many (about 10 minutes) while there are jobs to spare:
// each part also loads the models and reads the voice (about 2 minutes), and
// each job downloads the look and the voice (about 16 MB) once per video.
export const PART_MIN_FRAMES = 240;
// At most this many jobs at once. GitHub runs 20 jobs at a time for a free
// account; the rest are left for publishing, the video renderer and the others.
export const LIPSYNC_WORKERS = 14;

export type LipsyncKind = "full" | "circle";
// A part: frames [start, end) on its kind's frame grid, counted from the
// video's start (frame k is at k / fps seconds).
export type LipsyncPartPlan = { part: number; kind: LipsyncKind; fps: number; start: number; end: number };
export type LipsyncPlan = {
  // A landscape (long) video: the full-screen part uses the look's 16:9 close-up.
  wide: boolean;
  seconds: number;
  hook: number;
  // The circle's side in pixels (the circle part is made at this size).
  circle: number;
  parts: LipsyncPartPlan[];
};

// The frames of a kind that make `work` (counted in circle frames).
const kindFrames = (kind: LipsyncKind, work: number) => (kind === "full" ? Math.max(1, Math.floor(work / FULL_FRAME_WORK)) : work);

// How many parts `frames` of a kind make, for parts of about `work` each:
// never more than PART_FRAMES' work, and never split into parts of less than
// PART_MIN_FRAMES' work (a short hook stays one part).
function partCount(kind: LipsyncKind, frames: number, work: number): number {
  if (frames <= 0) return 0;
  const most = Math.ceil(frames / kindFrames(kind, work));
  const fewest = Math.ceil(frames / kindFrames(kind, PART_FRAMES));
  return Math.max(1, fewest, Math.min(most, Math.floor(frames / kindFrames(kind, PART_MIN_FRAMES))));
}

// The work in each part, in circle frames: the video's work shared by the
// jobs, so every part can start at once on a job of its own, as long as no
// part is larger than PART_FRAMES; never less than PART_MIN_FRAMES.
export function lipsyncPartWork(fullFrames: number, circleFrames: number): number {
  const count = (work: number) => partCount("full", fullFrames, work) + partCount("circle", circleFrames, work);
  const total = Math.max(0, fullFrames) * FULL_FRAME_WORK + Math.max(0, circleFrames);
  let work = Math.min(PART_FRAMES, Math.max(PART_MIN_FRAMES, Math.ceil(total / LIPSYNC_WORKERS)));
  // Two kinds of part, each rounded up, can come to more parts than there
  // are jobs: a little more work in each part instead.
  while (work < PART_FRAMES && count(work) > LIPSYNC_WORKERS) work++;
  return work;
}

function splitFrames(kind: LipsyncKind, fps: number, start: number, end: number, first: number, work: number): LipsyncPartPlan[] {
  const frames = end - start;
  if (frames <= 0) return [];
  const n = partCount(kind, frames, work);
  const size = Math.ceil(frames / n);
  const out: LipsyncPartPlan[] = [];
  for (let k = 0; k < n; k++) {
    const a = start + k * size;
    const b = Math.min(end, a + size);
    if (b > a) out.push({ part: first + out.length, kind, fps, start: a, end: b });
  }
  return out;
}

// The lip-sync to make for a video: the full-screen hook, then the circle to
// the end (a little past the planned length: the last part runs on to the end
// of the recorded voice anyway), each split into parts of similar work.
export function lipsyncPlan(opts: { sceneSeconds: number[]; chapters?: boolean[]; frame: Frame; corner: PresenterCorner }): LipsyncPlan {
  const wide = opts.frame.width > opts.frame.height;
  const seconds = Math.round((opts.sceneSeconds.reduce((sum, s) => sum + Math.max(1, s), 0) + 1) * 1000) / 1000;
  const hook = hookSeconds(opts.sceneSeconds, { long: wide, chapters: opts.chapters });
  const full = hook > 0 ? Math.ceil(Math.min(seconds, hook + FULL_TAIL_SECONDS) * LIPSYNC_FPS.full) : 0;
  const circleFrom = Math.floor(hook * LIPSYNC_FPS.circle);
  const circleTo = Math.ceil(seconds * LIPSYNC_FPS.circle);
  const work = lipsyncPartWork(full, circleTo - circleFrom);
  const parts = splitFrames("full", LIPSYNC_FPS.full, 0, full, 0, work);
  parts.push(...splitFrames("circle", LIPSYNC_FPS.circle, circleFrom, circleTo, parts.length, work));
  return { wide, seconds, hook, circle: circleLayout(opts.frame, opts.corner).d, parts };
}

// Parts left to make, workers to start for them.
export const lipsyncWorkers = (partsLeft: number): number => Math.max(0, Math.min(LIPSYNC_WORKERS, partsLeft));

// A short note for the owner on why a post has no presenter (or null when it has one).
export function presenterNote(p: PresenterSettings, post: PresenterPost): string | null {
  if (!p.enabled) return null;
  if (!p.consent) return "the presenter needs your confirmation in Settings";
  if (!p.voiceAssetId) return "the presenter needs a recording of your voice in Settings";
  if (readyLooks(p).length === 0) return "no look is ready yet";
  if (!PRESENTED_FORMATS.includes(formatOf(post))) return "the presenter appears in short and long videos only";
  if (isLong(post) && readyLooks(p, { wide: true }).length === 0) return "no look has its 16:9 close-up for long videos yet (Prepare again in Settings)";
  if (!english(post.language)) return "the cloned voice is English only for now";
  if (post.choice === "off") return "switched off for this post";
  if (p.scope === "chosen" && post.choice !== "on") return "not switched on for this post";
  if (p.scope === "shorts" && isLong(post) && post.choice !== "on") return "set to show you in short videos only";
  return null;
}
