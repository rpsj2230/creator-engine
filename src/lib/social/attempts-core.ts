// The latest attempt to connect a service, and what the Channels page says
// about it. Pure.
import type { OAuthKind } from "./oauth";

export type AttemptState = "started" | "connected" | "failed";
export type ConnectAttempt = { kind: OAuthKind; at: string; state: AttemptState; message: string };

const KINDS: OAuthKind[] = ["youtube", "meta", "linkedin", "instagram"];

export function parseAttempt(raw: unknown): ConnectAttempt | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || !KINDS.includes(r.kind as OAuthKind) || typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) return null;
  const state: AttemptState = r.state === "connected" || r.state === "failed" ? r.state : "started";
  return { kind: r.kind as OAuthKind, at: r.at, state, message: typeof r.message === "string" ? r.message : "" };
}

// A sign-in that was started this long ago and has not come back did not
// finish: the service kept the owner on its own page.
export const ATTEMPT_LOST_MS = 3 * 60_000;
// A failed or lost attempt is mentioned for this long.
export const ATTEMPT_SHOWN_MS = 24 * 3_600_000;

const SITE: Record<OAuthKind, string> = { youtube: "Google", meta: "Facebook", linkedin: "LinkedIn", instagram: "Instagram" };

// What Facebook (or another service) most often shows instead of sending the
// owner back, and what to change.
const HELP: Record<OAuthKind, string> = {
  meta: "Facebook stays on its own page when the Meta app is not set up for this sign-in. The message there says what is wrong: “Invalid Scopes” (add the permissions from step 4 to the app's use cases), “URL blocked” (the redirect address in step 5 does not match this app's address exactly), “Feature unavailable” or “App not active” (the app is not live, or you are not one of its roles). If you chose your Page and pressed Save, the app is told at once.",
  instagram: "Instagram stays on its own page when the Meta app is not set up for this sign-in: check the redirect address and the two permissions, and that your Instagram account is added as an Instagram tester.",
  linkedin: "LinkedIn stays on its own page when the redirect address does not match this app's address exactly, or the two products are not added to the LinkedIn app.",
  youtube: "Google stays on its own page when your Google account is not a test user of the project, or the redirect address does not match.",
};

export function attemptNotice(attempt: ConnectAttempt | null | undefined, connected: boolean, now: Date, when: (iso: string) => string): { tone: "failed" | "lost"; text: string } | null {
  if (!attempt || connected) return null;
  const age = now.getTime() - Date.parse(attempt.at);
  if (age > ATTEMPT_SHOWN_MS) return null;
  if (attempt.state === "failed") return { tone: "failed", text: `Your last attempt to connect (${when(attempt.at)}) came back from ${SITE[attempt.kind]} with this: ${attempt.message}` };
  if (attempt.state === "started" && age > ATTEMPT_LOST_MS) return { tone: "lost", text: `You started connecting at ${when(attempt.at)}, but ${SITE[attempt.kind]} never sent you back to this app, so nothing was connected. ${HELP[attempt.kind]}` };
  return null;
}
