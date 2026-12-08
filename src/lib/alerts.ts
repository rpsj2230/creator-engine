// Which notifications are alerts: something broke, or something needs the
// owner before a deadline. Only alerts count on the bell, in the menu and on
// the installed app's icon, and only they are pushed to the owner's devices.
// Everything else (a video is ready, a post went out…) is activity: kept in
// the Notifications page as a log, without a count. Pure: tested directly.

export type NotificationLike = { type: string; severity: string; title: string };

// Alerts raised by the app's own checks (deadlines, empty posting times…).
export const ALERT_TYPE = "alert";

const SERIOUS = new Set(["warning", "critical"]);
// Kinds whose warnings mean something broke: publishing and channel sign-ins,
// writing, the AI, and making a video.
const BREAKS = new Set(["publish", "generation", "ai", "video"]);

export function isAlert(n: NotificationLike): boolean {
  if (n.type === ALERT_TYPE) return true;
  if (/connection was removed/i.test(n.title)) return true;
  return BREAKS.has(n.type) && SERIOUS.has(n.severity);
}

// The same rule as a database filter (PostgREST "or"), for counting unread alerts.
export const ALERT_FILTER = `type.eq.${ALERT_TYPE},title.ilike."*connection was removed*",and(type.in.(${[...BREAKS].join(",")}),severity.in.(warning,critical))`;

// The number shown on the bell, the menu and the app icon: unread alerts,
// written as "99+" past 99.
export const badgeText = (n: number): string => (n > 99 ? "99+" : String(n));

// Each alert the app raises itself starts with a fixed label, so the same
// alert is updated instead of repeated (the count after the label changes).
export const ALERT_KEYS = {
  dueSoon: "Due soon:",
  emptySlots: "Empty posting times:",
  details: "Your details are needed:",
  videosFailed: "Videos could not be made:",
  storage: "Storage limit reached:",
  storageFull: "Storage nearly full:",
  terabox: "TeraBox archive stopped:",
  githubMinutes: "GitHub minutes running low:",
  githubRefused: "Videos are not being made:",
  backup: "Backup missing:",
  cpu: "Vercel allowance:",
} as const;

// Posts due today or tomorrow (in the brand's time zone) not approved yet.
export function dueSoonTitle(today: number, tomorrow: number): string {
  const count = today + tomorrow;
  const parts = [today > 0 ? `${today} today` : "", tomorrow > 0 ? `${tomorrow} tomorrow` : ""].filter(Boolean).join(", ");
  return `${ALERT_KEYS.dueSoon} ${count} post${count === 1 ? "" : "s"} not approved yet (${parts})`;
}
