// AI pictures for scenes come from a free daily allowance (Cloudflare Workers
// AI). When it is used up, every further request is refused until it renews at
// midnight UTC. A video built in that state would have plain backgrounds, so
// instead it waits for the renewal and is then built by itself. The owner can
// ask for it at once with plain backgrounds. Pure, so the timing is tested.

// Shown on a post that waits. A post that has waited before carries the count.
export const PICTURES_NOTE = "Waiting for pictures: today's free allowance for AI pictures is used up. The video is built by itself once the allowance renews (midnight UTC, 5:30 am in India).";
// Set when the owner asks for the video now, without pictures.
export const NO_PICTURES_NOTE = "Building this video now with plain backgrounds, as you asked.";

// After this many renewals without pictures the video is built anyway, so a
// problem with the picture account can never hold videos back for good.
export const MAX_PICTURE_WAITS = 3;

export const picturesNote = (waits: number): string => (waits <= 1 ? PICTURES_NOTE : `${PICTURES_NOTE} (day ${Math.floor(waits)})`);
export const isPicturesNote = (note: unknown): note is string => typeof note === "string" && note.startsWith(PICTURES_NOTE);
export const picturesWaits = (note: unknown): number => {
  if (!isPicturesNote(note)) return 0;
  const days = /\(day (\d+)\)$/.exec(note);
  return days ? Math.max(1, Number(days[1])) : 1;
};
// When the AI allowance is used up and the free photo libraries were only
// busy (they asked the app to slow down), the video is tried again within the
// hour rather than the next day. After this many tries it waits for the
// allowance like any other video.
export const PICTURES_BUSY_NOTE = "Waiting for pictures: today's free allowance for AI pictures is used up and the free photo libraries asked the app to slow down for a while. The video is tried again within the hour.";
export const MAX_BUSY_TRIES = 6;
export const BUSY_RETRY_MS = 50 * 60_000;
export const isPicturesBusyNote = (note: unknown): note is string => typeof note === "string" && note.startsWith(PICTURES_BUSY_NOTE);
export const picturesBusyNote = (tries: number): string => (tries <= 1 ? PICTURES_BUSY_NOTE : `${PICTURES_BUSY_NOTE} (try ${Math.floor(tries)})`);
export const busyTries = (note: unknown): number => {
  if (!isPicturesBusyNote(note)) return 0;
  const tries = /\(try (\d+)\)$/.exec(note);
  return tries ? Math.max(1, Number(tries[1])) : 1;
};
// Any note that means "this video waits for pictures".
export const isWaitingForPictures = (note: unknown): note is string => isPicturesNote(note) || isPicturesBusyNote(note);

// The note for a video that could not get pictures: a short wait when the
// libraries were only busy (up to MAX_BUSY_TRIES times), else the daily one.
export function waitNote(opts: { previous: unknown; busy: boolean; waited: number }): string {
  const tries = busyTries(opts.previous);
  if (opts.busy && tries < MAX_BUSY_TRIES) return picturesBusyNote(tries + 1);
  return picturesNote(Math.max(0, Math.floor(opts.waited)) + 1);
}

// Notes that are information for the owner, not an error.
export const isPictureInfo = (note: unknown): boolean => isWaitingForPictures(note) || note === NO_PICTURES_NOTE;

// How the worker treats pictures for one video:
//   "wait"     – if the allowance is used up, do not build; wait for it to renew;
//   "optional" – build even if pictures cannot be had (it has waited long enough);
//   "skip"     – do not ask for pictures at all (the owner wants it now).
export type PictureMode = "wait" | "optional" | "skip";
export function pictureMode(note: unknown): PictureMode {
  if (note === NO_PICTURES_NOTE) return "skip";
  return picturesWaits(note) >= MAX_PICTURE_WAITS ? "optional" : "wait";
}

// Whether a refusal from the picture service means "no more today" (as
// opposed to one picture that could not be made).
export const isPictureLimit = (message: string): boolean => /\b429\b|daily free allocation|neurons|quota|rate.?limit/i.test(message);

// The allowance renews at midnight UTC. A few minutes are left before the
// first attempt, so the renewal has certainly happened.
const RENEWAL_MARGIN_MS = 10 * 60_000;
export function lastRenewal(now: Date): Date {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + RENEWAL_MARGIN_MS;
  return new Date(midnight <= now.getTime() ? midnight : midnight - 86_400_000);
}

// Whether a post that began waiting at `since` can be tried again now.
export const picturesRenewed = (since: string | Date, now: Date): boolean => new Date(since).getTime() < lastRenewal(now).getTime();

// The owner's file storage refused downloads for the day (Backblaze B2's
// daily download cap): the video waits for the cap to renew at midnight UTC
// instead of failing, and is built by itself then.
export const STORAGE_CAP_NOTE = "Waiting for storage: today's download allowance of your file storage (Backblaze B2) is used up. The video is built by itself once it renews (midnight UTC, 8 am in Singapore). To have it sooner, raise the daily cap in Backblaze → Caps & Alerts.";
export const isStorageCapNote = (note: unknown): note is string => typeof note === "string" && note.startsWith(STORAGE_CAP_NOTE);
// The storage's own words for it (Backblaze: "download bandwidth or
// transaction (Class B) cap exceeded"), as passed on by the app.
// Also the app's own download budget (read-budget.ts), which stops reads just before the cap.
export const isStorageCapError = (text: unknown): boolean => typeof text === "string" && /cap exceeded|download cap reached|bandwidth or transaction|download budget/i.test(text);

// Whether a post with this note can be handed to the worker now: one that
// waits for the libraries after BUSY_RETRY_MS, one that waits for the
// allowance (or the storage cap) after it has renewed.
export function videoClaimable(note: unknown, updatedAt: string | Date, now: Date): boolean {
  if (isStorageCapNote(note)) return picturesRenewed(updatedAt, now);
  if (isPicturesBusyNote(note)) return now.getTime() - new Date(updatedAt).getTime() >= BUSY_RETRY_MS || picturesRenewed(updatedAt, now);
  return !isPicturesNote(note) || picturesRenewed(updatedAt, now);
}

// What each scene of a finished video shows: the owner's own photo or clip,
// an AI picture, a free stock photograph, or nothing (the plain background).
// "board": a teacher-style explainer drawn on the brand's background;
// "footage": a real stock video clip.
export type ScenePicture = "own" | "ai" | "stock" | "none" | "board" | "footage";
export const isScenePicture = (value: unknown): value is ScenePicture => value === "own" || value === "ai" || value === "stock" || value === "none" || value === "board" || value === "footage";

// The credits of the stock photographs in a video, each once.
export function stockCredits(scenes: { credit?: unknown }[]): string[] {
  return [...new Set(scenes.map((scene) => (typeof scene.credit === "string" ? scene.credit.replace(/\s+/g, " ").trim().slice(0, 160) : "")).filter(Boolean))];
}

// A line for the owner when a finished video has scenes without a picture.
export function missingPicturesLine(pictures: unknown[]): string {
  const known = pictures.filter(isScenePicture);
  const none = known.filter((p) => p === "none").length;
  if (known.length === 0 || none === 0) return "";
  return none === known.length
    ? `None of this video's ${known.length} scenes has a picture: they show your brand's plain background.`
    : `${none} of this video's ${known.length} scenes have no picture: they show your brand's plain background.`;
}

// The System check's line about pictures: videos that wait for the allowance,
// or the latest video and whether every scene of it has a picture.
export type PicturesCheck = { id: "pictures"; label: string; state: "ok" | "attention" | "off"; detail: string; fix?: string; href?: string };
export function picturesCheck(opts: { waiting: { id: string; title: string }[]; recent: { id: string; title: string; pictures: unknown[] }[] }): PicturesCheck {
  const label = "Pictures in videos";
  if (opts.waiting.length > 0) {
    const first = opts.waiting[0];
    return {
      id: "pictures",
      label,
      state: "attention",
      detail: `${opts.waiting.length} video${opts.waiting.length === 1 ? " is" : "s are"} waiting for pictures (first: “${first.title}”). Today's free allowance for AI pictures is used up and no free stock photograph could be found either; ${opts.waiting.length === 1 ? "it is" : "they are"} built by ${opts.waiting.length === 1 ? "itself" : "themselves"} once the allowance renews (midnight UTC, 5:30 am in India). Nothing is needed from you.`,
      fix: "Only if you want one sooner: open the post and press “Build it now without pictures”. Attaching your own photos or clips to a post also avoids the wait, since they need no allowance.",
      href: `/content/${first.id}`,
    };
  }
  const latest = opts.recent.find((video) => video.pictures.some(isScenePicture));
  if (!latest) {
    return { id: "pictures", label, state: "off", detail: "No video has been built since this line was added, so there is nothing to report yet. Scenes use your own photos and clips first, then an AI picture from the free daily allowance, then a free stock photograph." };
  }
  const known = latest.pictures.filter(isScenePicture);
  const none = known.filter((p) => p === "none").length;
  const ai = known.filter((p) => p === "ai").length;
  const own = known.filter((p) => p === "own").length;
  const stock = known.filter((p) => p === "stock").length;
  if (none > 0) {
    return {
      id: "pictures",
      label,
      state: "attention",
      detail: `The latest video, “${latest.title}”, has no picture on ${none} of its ${known.length} scenes: they show your brand's plain background.`,
      fix: "Open the post and press “Re-render video”. If the free picture allowance is still used up, the video waits and is built by itself after it renews.",
      href: `/content/${latest.id}`,
    };
  }
  const boards = known.filter((p) => p === "board").length;
  const footage = known.filter((p) => p === "footage").length;
  return { id: "pictures", label, state: "ok", detail: `The latest video, “${latest.title}”, has a visual on every one of its ${known.length} scenes (${footage} stock video clip${footage === 1 ? "" : "s"}, ${boards} explainer board${boards === 1 ? "" : "s"}, ${ai} AI picture${ai === 1 ? "" : "s"}, ${stock} free stock photo${stock === 1 ? "" : "s"}, ${own} of your own).`, href: `/content/${latest.id}` };
}
