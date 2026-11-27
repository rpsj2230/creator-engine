// Whether a connected channel can still be used, and for how long.
//
// While a Google project is in "Testing", Google ends every sign-in 7 days
// after it was made; LinkedIn ends every sign-in 60 days after it was made.
// Both say so when the sign-in is made, so the app can show the date and warn
// the day before, instead of the owner finding out from a post that did not
// go out. Facebook's Page access has no end date, but the owner (or Meta) can
// withdraw it at any time; the app notices that and says so. Pure.

import type { SocialPlatform } from "./core";

export type ConnectionHealth = {
  state: "ok" | "ended";
  connectedAt: string;
  // When Google will end the sign-in, if it said so (it does for a project in Testing).
  refreshExpiresAt: string | null;
  endedAt: string | null;
  // The owner has been told the end is near.
  warned: boolean;
};

export const WARN_HOURS_BEFORE = 36;
// A connection Google has ended is removed after this long if it is not
// renewed, so nothing about the account is kept indefinitely.
export const REMOVE_ENDED_AFTER_DAYS = 21;

export function parseHealth(raw: unknown): ConnectionHealth | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || typeof r.connectedAt !== "string" || Number.isNaN(Date.parse(r.connectedAt))) return null;
  const date = (value: unknown) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
  return { state: r.state === "ended" ? "ended" : "ok", connectedAt: r.connectedAt, refreshExpiresAt: date(r.refreshExpiresAt), endedAt: date(r.endedAt), warned: r.warned === true };
}

// The end date Google gave with a new sign-in, if any (seconds from now).
export function expiryFromGrant(refreshTokenExpiresIn: unknown, now: Date): string | null {
  const seconds = Number(refreshTokenExpiresIn);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(now.getTime() + seconds * 1000).toISOString() : null;
}

export const newHealth = (now: Date, refreshExpiresAt: string | null): ConnectionHealth => ({ state: "ok", connectedAt: now.toISOString(), refreshExpiresAt, endedAt: null, warned: false });

// Google's way of saying a sign-in is no longer valid (ended, or withdrawn).
export const isReconnectError = (message: string): boolean => /invalid_grant|expired or revoked|invalid_token|unauthorized_client/i.test(message);

export const RECONNECT_MESSAGE =
  "Google has ended the YouTube sign-in, so nothing can be uploaded until it is connected again. While a Google project is in “Testing”, Google ends every sign-in 7 days after it is made. Open Channels and press “Connect again”.";

export const LINKEDIN_RECONNECT_MESSAGE =
  "LinkedIn has ended the sign-in, so nothing can be posted to LinkedIn until it is connected again. LinkedIn ends every sign-in 60 days after it is made. Open Channels and press “Connect again”.";

export const META_RECONNECT_MESSAGE =
  "Meta has ended the app's access, so nothing can be posted to Facebook or Instagram until it is connected again. This happens when the app is removed in Facebook's or Instagram's settings, the password is changed, or Meta withdraws the access. Open Channels and press “Connect again”.";

// What the owner is told when a channel's sign-in has ended.
export function reconnectMessage(platform: SocialPlatform): string {
  if (platform === "linkedin") return LINKEDIN_RECONNECT_MESSAGE;
  if (platform === "facebook" || platform === "instagram") return META_RECONNECT_MESSAGE;
  return RECONNECT_MESSAGE;
}
export const isEndedMessage = (message: string): boolean => message === RECONNECT_MESSAGE || message === LINKEDIN_RECONNECT_MESSAGE || message === META_RECONNECT_MESSAGE;

// Meta's way of saying a token no longer works (its error code 190).
export const isMetaReconnectError = (message: string): boolean =>
  /error validating access token|has not authorized application|session has expired|session has been invalidated|access token has expired|"code"\s*:\s*190\b/i.test(message);

// LinkedIn's: an HTTP 401, or one of its token errors.
export const isLinkedInReconnectError = (status: number, message: string): boolean => status === 401 || /invalid_token|expired_token|EXPIRED_ACCESS_TOKEN|REVOKED_ACCESS_TOKEN|INVALID_ACCESS_TOKEN/i.test(message);

const hoursUntil = (iso: string, now: Date): number => (Date.parse(iso) - now.getTime()) / 3_600_000;

export function hasEnded(health: ConnectionHealth, now: Date): boolean {
  return health.state === "ended" || (health.refreshExpiresAt !== null && hoursUntil(health.refreshExpiresAt, now) <= 0);
}

// The end is near enough to tell the owner, and they have not been told yet.
export function shouldWarn(health: ConnectionHealth, now: Date): boolean {
  if (health.state !== "ok" || health.warned || !health.refreshExpiresAt) return false;
  const hours = hoursUntil(health.refreshExpiresAt, now);
  return hours > 0 && hours <= WARN_HOURS_BEFORE;
}

export function shouldRemove(health: ConnectionHealth, now: Date): boolean {
  const ended = health.endedAt ?? (health.refreshExpiresAt && hoursUntil(health.refreshExpiresAt, now) <= 0 ? health.refreshExpiresAt : null);
  return ended !== null && now.getTime() - Date.parse(ended) > REMOVE_ENDED_AFTER_DAYS * 86_400_000;
}

export function formatWhen(iso: string, timeZone: string | null | undefined): string {
  // "Tue, 1 Dec, 5:30 pm IST": the audience and the owner's clock are India's.
  const options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true };
  try {
    return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: timeZone || "UTC", timeZoneName: "short" }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC", timeZoneName: "short" }).format(new Date(iso));
  }
}

const inWords = (hours: number): string => (hours < 1 ? "in less than an hour" : hours < 36 ? `in about ${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"}` : `in ${Math.round(hours / 24)} days`);

// What to tell the owner about a connected channel: nothing to do, the end is
// coming, or it has ended.
export type ConnectionNotice = { tone: "ok" | "soon" | "ended"; text: string };
export function connectionNotice(health: ConnectionHealth | null, now: Date, timeZone?: string | null, platform: SocialPlatform = "youtube"): ConnectionNotice {
  if (!health) return { tone: "ok", text: "" };
  if (platform === "facebook" || platform === "instagram") {
    return health.state === "ended"
      ? { tone: "ended", text: `Meta has ended the app's access, so nothing can be posted to ${platform === "instagram" ? "Instagram" : "Facebook"} until you connect again. This happens when the app is removed in Facebook's or Instagram's settings, the password is changed, or Meta withdraws the access.` }
      : { tone: "ok", text: "" };
  }
  if (platform === "linkedin") {
    if (hasEnded(health, now)) return { tone: "ended", text: "LinkedIn has ended this sign-in, so nothing can be posted to LinkedIn until you connect again. LinkedIn ends every sign-in 60 days after it is made." };
    if (!health.refreshExpiresAt) return { tone: "ok", text: "" };
    const hours = hoursUntil(health.refreshExpiresAt, now);
    const when = `${formatWhen(health.refreshExpiresAt, timeZone)} (${inWords(hours)})`;
    return hours <= WARN_HOURS_BEFORE
      ? { tone: "soon", text: `LinkedIn will end this sign-in on ${when}. Connect again now to start a fresh 60 days.` }
      : { tone: "ok", text: `LinkedIn ends every sign-in 60 days after it is made; this one ends on ${when}. You are told the day before; connecting again starts a fresh 60 days.` };
  }
  if (hasEnded(health, now)) {
    return { tone: "ended", text: "Google has ended this sign-in, so nothing can be uploaded until you connect again. While your Google project is in “Testing”, Google ends every sign-in 7 days after it is made." };
  }
  if (health.refreshExpiresAt) {
    const hours = hoursUntil(health.refreshExpiresAt, now);
    const when = `${formatWhen(health.refreshExpiresAt, timeZone)} (${inWords(hours)})`;
    return hours <= WARN_HOURS_BEFORE
      ? { tone: "soon", text: `Google will end this sign-in on ${when}, because your Google project is in “Testing”. Connect again now to start a fresh 7 days.` }
      : { tone: "ok", text: `Your Google project is in “Testing”, so Google will end this sign-in on ${when}. You are told the day before; connecting again starts a fresh 7 days.` };
  }
  return { tone: "ok", text: "Google set no end date for this sign-in." };
}
