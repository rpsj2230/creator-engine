// TeraBox, used only as an archive for published videos. TeraBox gives its
// developer keys to approved partners only, so the app talks to TeraBox the
// way TeraBox's own website does, with the owner's login (the `ndus` cookie).
// This is unofficial: TeraBox can change it at any time, so every failure is
// classified, recorded and shown to the owner (alert, System check, Needs me).
// The parts here are pure, so they can be tested without TeraBox.

export const TERABOX_PROVIDER = "terabox";
export const TERABOX_APP_ID = "250528";
// TeraBox's own desktop app; its web endpoints answer this client.
export const TERABOX_UA = "terabox;1.37.0.7;PC;PC-Windows;10.0.22631;WindowsTeraBox";
export const TERABOX_BASE = "https://www.terabox.com";
export const CHUNK_BYTES = 4 * 1024 * 1024;
export const ARCHIVE_FOLDER = "/Social Media archive";
// The storage table's "bucket" for the TeraBox account. TeraBox has no
// buckets (the folder above is fixed), but every storage row needs a name
// the database accepts: letters, numbers, "-" and "_", 3 to 128 long.
export const TERABOX_BUCKET = "terabox-archive";

export const ARCHIVE_SETTINGS_ACTION = "storage.archive_settings";
export const ARCHIVE_HEALTH_ACTION = "terabox.health";
export const ARCHIVE_DAY_CHOICES = [7, 30, 90] as const;
// null: paused by the owner. Until the owner chooses, videos move after 7 days.
export type ArchiveSettings = { afterDays: number | null };
export const DEFAULT_ARCHIVE_DAYS = 7;
// The connection (login, and one archived video played back) is checked once
// a day; after a failure, once more an hour later, so one blip raises nothing
// and a real problem is reported within the hour.
export const CHECK_EVERY_HOURS = 24;

// Moving happens once a night (the owner's choice), in the brand's own time
// zone: from 1 am, with the passes until 5 am finishing what the first could
// not (each pass moves up to 10 videos). "Move due videos now" works any time.
export const ARCHIVE_NIGHT = { fromHour: 1, toHour: 5 } as const;
export function inArchiveNight(at: Date, timeZone: string, night: { fromHour: number; toHour: number } = ARCHIVE_NIGHT): boolean {
  let hour: number;
  try {
    hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));
  } catch {
    hour = at.getUTCHours();
  }
  return hour >= night.fromHour && hour < night.toHour;
}
export const RECHECK_AFTER_FAILURE_HOURS = 1;

export function isS3Provider(provider: string): boolean {
  return provider === "cloudflare_r2" || provider === "backblaze_b2" || provider === "s3_compatible";
}
// Storage that only keeps archived files: never chosen for new files.
export function isArchiveProvider(provider: string): boolean {
  return provider === TERABOX_PROVIDER;
}

// The owner may paste the cookie value alone, `ndus=…`, or the whole cookie
// line copied from the browser. Only `ndus` is kept.
export function parseTeraboxCookie(input: string): string | null {
  const text = input.trim().replace(/^cookie:\s*/i, "");
  const match = /(?:^|;\s*)ndus=([^;\s]+)/.exec(text);
  const value = match ? match[1] : /^[A-Za-z0-9_\-.%]{20,}$/.test(text) ? text : null;
  return value ? `ndus=${value}` : null;
}

// The token TeraBox's web page sets for itself, read from the page's HTML.
export function extractJsToken(html: string): string | null {
  const match = /window\.jsToken%20%3D%20a%7D%3Bfn%28%22(.+?)%22%29/.exec(html) ?? /window\.jsToken\s*=\s*a\}\s*;\s*fn\(\s*"(.+?)"\s*\)/.exec(html);
  return match ? match[1] : null;
}

// The download signature TeraBox's page computes (an RC4 stream over sign1,
// keyed with sign3), base64-encoded.
export function teraboxSign(key: string, text: string): string {
  const k = Array.from({ length: 256 }, (_, i) => key.charCodeAt(i % key.length) & 255);
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + k[i]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(text.length);
  for (let q = 0, i = 0, j = 0; q < text.length; q++) {
    i = (i + 1) % 256;
    j = (j + s[i]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
    out[q] = (text.charCodeAt(q) & 255) ^ s[(s[i] + s[j]) % 256];
  }
  return Buffer.from(out).toString("base64");
}

export function chunkRanges(size: number, chunk = CHUNK_BYTES): { start: number; end: number }[] {
  if (size <= 0) return [{ start: 0, end: 0 }];
  const out: { start: number; end: number }[] = [];
  for (let start = 0; start < size; start += chunk) out.push({ start, end: Math.min(size, start + chunk) });
  return out;
}

// A readable, unique place for a post's video in the archive, filed by the
// day it was published (its first channel, in the brand's time zone):
// /Social Media archive/2026-11/2026-11-25/<title>-<id>.mp4
export function archivePath(post: { id: string; title: string }, publishedDay: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(publishedDay) ? publishedDay : "undated";
  const month = day === "undated" ? "undated" : day.slice(0, 7);
  const name = post.title.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "post";
  return `${ARCHIVE_FOLDER}/${month}/${day}/${name}-${post.id.slice(0, 8)}.mp4`;
}

// What went wrong, in terms of what the owner (or a code update) can do.
export type FailureKind = "login" | "region" | "changed" | "network" | "full";
export class TeraboxError extends Error {
  constructor(
    public kind: FailureKind,
    message: string,
  ) {
    super(message);
  }
}

// `said`: TeraBox's own words for the error, when it gives any (kept short),
// so an unexpected answer can be understood from the alert alone.
export function classifyErrno(errno: number, where: string, said = ""): TeraboxError {
  const note = said.trim() ? `: “${said.trim().replace(/\s+/g, " ").slice(0, 120)}”` : "";
  if (errno === -6) return new TeraboxError("login", `TeraBox no longer accepts the saved login (${where}, errno ${errno}).`);
  if (errno === 9000) return new TeraboxError("region", `TeraBox says it is not available from the app's server region (${where}).`);
  if (errno === -10) return new TeraboxError("full", `The TeraBox account is full (${where}, errno ${errno}).`);
  return new TeraboxError("changed", `TeraBox answered in an unexpected way (${where}, errno ${errno}${note}).`);
}

// The servers to send upload parts to, best first: the ones TeraBox names for
// the account (asked at its own address and at the Japanese data address),
// the account's regional data server, then the usual one. Each is a
// *.terabox.com host; repeats are dropped.
export function uploadHostCandidates(named: (string | null | undefined)[], base: string): string[] {
  const ok = (h: string | null | undefined): h is string => Boolean(h && /^[a-z0-9.-]+\.terabox\.com$/i.test(h));
  const prefix = /^https:\/\/([a-z0-9-]+)\.terabox\.com$/i.exec(base)?.[1];
  const regional = prefix && prefix !== "www" ? `${prefix}-data.terabox.com` : null;
  return [...new Set([...named, regional, "c-jp.terabox.com"].filter(ok).map((h) => h.toLowerCase()))];
}

export const KIND_TEXT: Record<FailureKind, { title: string; fix: string }> = {
  login: { title: "TeraBox login expired", fix: "Sign in to terabox.com in your browser, copy the new “ndus” cookie, and paste it on the Storage page (TeraBox archive → Update login)." },
  region: { title: "TeraBox refuses the app's server", fix: "TeraBox blocks the region the app runs in. Nothing to do on your side; the archive waits. Ask Claude to look at it if it lasts." },
  changed: { title: "TeraBox changed how it works", fix: "TeraBox changed its website, so the app's connection needs a code update. Ask Claude to fix the TeraBox archive; your videos stay where they are meanwhile." },
  network: { title: "TeraBox could not be reached", fix: "Usually passes by itself. If it lasts a day, check that terabox.com opens for you." },
  full: { title: "TeraBox account is full", fix: "Free up space in TeraBox, or turn the archive off on the Storage page." },
};

// The archive's state, from its last checks: a login problem is shown at
// once; others only after two failures in a row, so one blip raises nothing.
export type HealthEntry = { ok: boolean; kind?: FailureKind; message?: string; at: string };
export type ArchiveHealth = { state: "ok" | "broken" | "unknown"; kind?: FailureKind; message?: string; since?: string; lastOk?: string };
export function archiveHealth(entries: HealthEntry[]): ArchiveHealth {
  if (entries.length === 0) return { state: "unknown" };
  const sorted = [...entries].sort((a, b) => b.at.localeCompare(a.at));
  const lastOk = sorted.find((e) => e.ok)?.at;
  if (sorted[0].ok) return { state: "ok", lastOk };
  const failures: HealthEntry[] = [];
  for (const e of sorted) {
    if (e.ok) break;
    failures.push(e);
  }
  const latest = failures[0];
  const broken = latest.kind === "login" || latest.kind === "full" || failures.length >= 2;
  return broken
    ? { state: "broken", kind: latest.kind, message: latest.message, since: failures[failures.length - 1].at, lastOk }
    : { state: "ok", lastOk };
}

export function parseArchiveSettings(details: unknown): ArchiveSettings {
  const days = Number((details as { afterDays?: unknown } | null)?.afterDays);
  return { afterDays: (ARCHIVE_DAY_CHOICES as readonly number[]).includes(days) ? days : null };
}

// Which published videos are due to move: every channel went out at least
// `afterDays` ago, the video is the app's own, and it is still on S3 storage.
export type ArchivePost = { id: string; title: string; status: string; video_asset_id: string | null };
export type ArchiveJob = { content_id: string; status: string; published_at: string | null; updated_at: string | null };
export function dueForArchive(posts: ArchivePost[], jobs: ArchiveJob[], onS3: Set<string>, afterDays: number, now: number): { post: ArchivePost; outAt: string; firstOut: string }[] {
  const jobsOf = new Map<string, ArchiveJob[]>();
  for (const j of jobs) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  const out: { post: ArchivePost; outAt: string; firstOut: string }[] = [];
  for (const p of posts) {
    if (p.status !== "published" || !p.video_asset_id || !onS3.has(p.video_asset_id)) continue;
    const list = jobsOf.get(p.id) ?? [];
    if (list.length === 0 || list.some((j) => j.status !== "published" && j.status !== "canceled")) continue;
    const times = list.filter((j) => j.status === "published").map((j) => j.published_at ?? j.updated_at ?? "");
    if (times.length === 0 || times.some((t) => Number.isNaN(Date.parse(t)))) continue;
    const sorted = times.sort();
    const last = sorted.at(-1)!;
    if (now - Date.parse(last) >= afterDays * 86_400_000) out.push({ post: p, outAt: last, firstOut: sorted[0] });
  }
  return out.sort((a, b) => a.outAt.localeCompare(b.outAt));
}
