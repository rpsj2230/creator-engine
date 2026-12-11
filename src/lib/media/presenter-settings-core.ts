// The owner's controls for the covers that show them (Settings → Presenter,
// and each campaign's page): how many covers show them, which cover styles
// are on, the styles they add, their photos for covers and a campaign's
// style. The form rules live here, pure and tested; presenter-actions.ts
// saves what they return with updatePresenter.
import {
  addPhoto,
  cleanLabel,
  COVER_SHARE_DEFAULT,
  COVER_SHARE_STEPS,
  MAX_CUSTOM_STYLES,
  MAX_PHOTOS,
  PRESENTER_TAG,
  styleKey,
  type PresenterSettings,
} from "./presenter-core";
import {
  allCoverStyles,
  COVER_BACKDROPS,
  COVER_KEYS,
  COVER_PART_LABELS,
  COVER_SIDES,
  COVER_TONES,
  COVER_WORDS,
  COVER_YOU,
  fixStyle,
  newStyleKey,
  type CoverStyleSpec,
} from "./cover-style-core";
import { isSystemMade } from "./system-media";

// ------------------------------------------------------------------ share

// The choices of "Covers that show me", as the select shows them.
export function coverShareLabel(share: number): string {
  if (share === COVER_SHARE_DEFAULT) return `${share}% (default)`;
  if (share === 0) return "0% (none: every cover is the usual one)";
  if (share === 100) return "100% (every cover)";
  return `${share}%`;
}

// The step nearest a saved share (the select offers the steps only).
export function shareStep(share: number): number {
  return COVER_SHARE_STEPS.reduce<number>((best, s) => (Math.abs(s - share) < Math.abs(best - share) ? s : best), COVER_SHARE_DEFAULT);
}

// The share sent by the form: one of the steps, else the default.
export function readCoverShare(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return (COVER_SHARE_STEPS as readonly number[]).includes(n) ? n : COVER_SHARE_DEFAULT;
}

// ------------------------------------------------------------------ styles

// The parts of a style as the form asks for them, in order. Each is sent as
// `style_<part>`; "Words large behind me" as `style_behind`.
export const STYLE_PARTS = [
  { part: "you", title: "How you appear", options: COVER_YOU },
  { part: "side", title: "Where you stand", options: COVER_SIDES },
  { part: "words", title: "Where the words go", options: COVER_WORDS },
  { part: "backdrop", title: "Behind you", options: COVER_BACKDROPS },
  { part: "tone", title: "The picture's colours", options: COVER_TONES },
  { part: "keys", title: "Key words", options: COVER_KEYS },
] as const;
export type StylePart = (typeof STYLE_PARTS)[number]["part"];
export const styleField = (part: StylePart | "behind"): string => `style_${part}`;

export function partLabel(part: StylePart, value: string): string {
  return (COVER_PART_LABELS[part] as Record<string, string>)[value] ?? value;
}

// The parts as chosen (before they are settled), from a form or a page.
export type RawStyle = { [K in StylePart]?: string } & { behind?: boolean };

export function rawStyle(spec: CoverStyleSpec): RawStyle {
  return { you: spec.you, side: spec.side, words: spec.words, backdrop: spec.backdrop, tone: spec.tone, keys: spec.keys, behind: spec.behind };
}

// The style a form describes, settled so its parts go together (fixStyle).
export function readStyleSpec(get: (name: string) => unknown): CoverStyleSpec {
  const raw: Record<string, unknown> = {};
  for (const { part } of STYLE_PARTS) raw[part] = get(styleField(part));
  const behind = get(styleField("behind"));
  raw.behind = behind === "on" || behind === true;
  return fixStyle(raw);
}

// What fixStyle changed in the owner's choices, in plain words, so the form
// can say why the preview differs from what was chosen.
export function settledNotes(raw: RawStyle, spec: CoverStyleSpec): string[] {
  const notes: string[] = [];
  if (raw.side && raw.side !== spec.side) notes.push(`Where you stand: ${partLabel("side", spec.side).toLowerCase()} (${partLabel("you", spec.you)} is always in the middle).`);
  if (raw.words && raw.words !== spec.words) notes.push(`Where the words go: ${partLabel("words", spec.words).toLowerCase()}.`);
  if (raw.backdrop && raw.backdrop !== spec.backdrop) notes.push("Behind you: not used, the picture fills the cover.");
  if (raw.behind && !spec.behind) notes.push("Words large behind me: only with Cut out, In the middle and the words Above.");
  return notes;
}

// Another style that draws exactly the same (null if none).
export function sameStyleAs(styles: readonly { key: string; name: string; spec: CoverStyleSpec }[], spec: CoverStyleSpec, exceptKey?: string | null): string | null {
  const wanted = JSON.stringify(fixStyle(spec));
  return styles.find((s) => s.key !== exceptKey && JSON.stringify(fixStyle(s.spec)) === wanted)?.name ?? null;
}

export type StyleResult = { ok: true; settings: PresenterSettings; key: string; name: string } | { ok: false; error: string };

// Adds a style (no id) or changes an added one (its id). Built-in styles
// cannot be changed; names are unique; the parts are stored settled.
export function withCustomStyle(p: PresenterSettings, input: { id?: unknown; name: unknown; spec: unknown }, random: () => number = Math.random): StyleResult {
  const name = cleanLabel(input.name);
  if (!name) return { ok: false, error: "Name the style, for example “Navy poster”." };
  const editing = input.id !== undefined && input.id !== null && input.id !== "";
  const id = editing ? styleKey(input.id) : null;
  if (editing && (!id || !p.customStyles.some((c) => c.id === id))) return { ok: false, error: "That style is no longer there, or is built in and cannot be changed." };
  const clash = allCoverStyles(p).find((s) => s.key !== id && s.name.toLowerCase() === name.toLowerCase());
  if (clash) return { ok: false, error: `A style called “${clash.name}” is already there. Choose another name.` };
  const spec: Record<string, unknown> = { ...fixStyle(input.spec) };
  if (id) return { ok: true, key: id, name, settings: { ...p, customStyles: p.customStyles.map((c) => (c.id === id ? { id, name, spec } : c)) } };
  if (p.customStyles.length >= MAX_CUSTOM_STYLES) return { ok: false, error: `At most ${MAX_CUSTOM_STYLES} added styles. Remove one first.` };
  const key = newStyleKey(p, random);
  return { ok: true, key, name, settings: { ...p, customStyles: [...p.customStyles, { id: key, name, spec }] } };
}

// Switches a style on or off (null: no such style). Keys of styles no
// longer there are dropped from the list on the way.
export function withStyleOn(p: PresenterSettings, key: unknown, on: boolean): PresenterSettings | null {
  const k = styleKey(key);
  const all = allCoverStyles(p);
  if (!k || !all.some((s) => s.key === k)) return null;
  const known = new Set(all.map((s) => s.key));
  const off = p.coverStylesOff.filter((x) => x !== k && known.has(x));
  return { ...p, coverStylesOff: on ? off : [...off, k] };
}

// Removes an added style; campaigns that used it take turns again.
export function withoutCustomStyle(p: PresenterSettings, id: string): PresenterSettings {
  const campaignStyles = Object.fromEntries(Object.entries(p.campaignStyles).filter(([, style]) => style !== id));
  return { ...p, customStyles: p.customStyles.filter((c) => c.id !== id), coverStylesOff: p.coverStylesOff.filter((k) => k !== id), campaignStyles };
}

export const everyStyleOff = (p: PresenterSettings): boolean => allCoverStyles(p).every((s) => !s.on);

// ------------------------------------------------------------------ campaigns

export const AUTO_STYLE = "auto";

// The campaign page's choice: "Automatic" and every style that is on, and
// the style saved for the campaign (shown even if switched off since).
export function campaignStyleChoice(p: PresenterSettings, campaignId: string): { current: string; options: { value: string; label: string }[] } {
  const styles = allCoverStyles(p);
  const chosen = styles.find((s) => s.key === p.campaignStyles[campaignId]) ?? null;
  const options = [{ value: AUTO_STYLE, label: "Automatic (takes turns)" }, ...styles.filter((s) => s.on).map((s) => ({ value: s.key, label: s.name }))];
  if (chosen && !chosen.on) options.push({ value: chosen.key, label: `${chosen.name} (switched off: covers take turns)` });
  return { current: chosen ? chosen.key : AUTO_STYLE, options };
}

// The value sent for a campaign: "auto", a style that is on, or the one
// already saved (null: not a choice on offer).
export function readCampaignStyle(p: PresenterSettings, campaignId: string, value: unknown): string | null {
  if (value === AUTO_STYLE) return AUTO_STYLE;
  const key = styleKey(value);
  if (!key) return null;
  const style = allCoverStyles(p).find((s) => s.key === key);
  if (!style) return null;
  return style.on || p.campaignStyles[campaignId] === key ? key : null;
}

// ------------------------------------------------------------------ photos

export type LibraryPicture = { id: string; title: string; tags: string[] | null; uploaded_by?: string | null };

// A picture the owner put in the Media library themselves: not one the app
// made (slides, covers, the brand kit, the presenter worker's files). Photos
// dropped in the presenter's folder carry the presenter tag, but were
// uploaded by the owner; the worker's own files were not.
export function isOwnPicture(a: Pick<LibraryPicture, "tags" | "uploaded_by">): boolean {
  const tags = a.tags ?? [];
  const rest = tags.filter((t) => t !== PRESENTER_TAG);
  if (isSystemMade(rest) || rest.some((t) => /^(look|photo|lipsync):/.test(t))) return false;
  return tags.includes(PRESENTER_TAG) ? Boolean(a.uploaded_by) : true;
}

// The pictures that can be added as photos for covers.
export function photoChoices(pictures: readonly LibraryPicture[], p: PresenterSettings): { id: string; title: string }[] {
  const taken = new Set(p.photos.map((x) => x.id));
  return pictures.filter((a) => !taken.has(a.id) && isOwnPicture(a)).map((a) => ({ id: a.id, title: a.title }));
}

// A photo's name: the owner's, else the file's title without its extension.
export function photoLabel(label: unknown, title: string | null | undefined): string {
  return cleanLabel(label) || cleanLabel((title ?? "").replace(/\.[a-z0-9]{2,5}$/i, "")) || "Photo";
}

export type PhotoResult = { ok: true; settings: PresenterSettings } | { ok: false; error: string };

// Adds a photo for covers, with the same checks as a look.
export function withNewPhoto(p: PresenterSettings, photo: { id: string; label: string }): PhotoResult {
  if (!p.consent) return { ok: false, error: "First tick the confirmation above and save, then add your photos." };
  if (p.photos.some((x) => x.id === photo.id)) return { ok: false, error: "That photo is already one of your photos for covers." };
  if (p.photos.length >= MAX_PHOTOS) return { ok: false, error: `At most ${MAX_PHOTOS} photos. Remove one first.` };
  const next = addPhoto(p, photo);
  return next === p ? { ok: false, error: "That photo could not be added." } : { ok: true, settings: next };
}
