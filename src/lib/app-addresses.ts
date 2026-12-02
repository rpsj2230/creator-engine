// The app answers at two addresses: a main one (the owner's own domain, for
// people) and a backup (the Vercel address, which keeps working when the own
// domain's DNS does not). Machines (the workers, the database timer, the
// app's calls to itself) use the backup first; links for people use the main
// one. Every sign-in with an outside service works on either, as long as both
// return addresses are registered with that service. Pure.

export type AppAddresses = { main: string | null; backup: string | null };

const unique = (list: (string | null | undefined)[]): string[] => [...new Set(list.filter((x): x is string => Boolean(x)).map((x) => x.replace(/\/+$/, "")))];

// The order to try for the app's own background calls.
export const machineOrder = (a: AppAddresses, env: string[] = []): string[] => unique([a.backup, ...env, a.main]);
// The order to show people.
export const peopleOrder = (a: AppAddresses): string[] => unique([a.main, a.backup]);

// Where a sign-in with an outside service (Facebook, Google, ...) must start.
// The service only sends people back to the return addresses registered
// with it, which are the app's two addresses. Opened anywhere else (a Vercel
// preview address such as creator-engine-git-main-...vercel.app), the
// sign-in moves first to the backup address, which always answers, else to
// the main one. Null: stay (already on one of them, nothing known, or a
// computer of the developer's own).
export function signInOrigin(current: string, a: AppAddresses): string | null {
  const here = current.replace(/\/+$/, "").toLowerCase();
  const host = here.replace(/^https?:\/\//, "").split(/[/:]/)[0];
  if (host === "localhost" || host === "127.0.0.1") return null;
  const known = peopleOrder(a).map((x) => x.toLowerCase());
  if (known.length === 0 || known.includes(here)) return null;
  return (a.backup ?? a.main ?? "").replace(/\/+$/, "") || null;
}

// Each address with a path, joined for an instruction: "A and B".
export function atBoth(a: AppAddresses, path: string, fallback = ""): string {
  const list = peopleOrder(a).map((base) => `${base}${path}`);
  if (list.length === 0) return fallback ? `${fallback}${path}` : path;
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

export type OutsideSetting = { where: string; what: string; values: string[]; note?: string };

// Every setting outside the app that names the app's address, with what to
// enter. Return addresses go in for both addresses, so signing in works on
// either; the workers and the timer keep the backup address.
export function outsideSettings(a: AppAddresses): OutsideSetting[] {
  const people = peopleOrder(a);
  const each = (path: string) => people.map((base) => `${base}${path}`);
  const main = a.main ?? a.backup ?? "";
  const backup = a.backup ?? a.main ?? "";
  const host = (url: string) => url.replace(/^https:\/\//, "");
  return [
    { where: "Vercel → Project → Settings → Domains", what: "Both addresses, each serving the app (no redirect from one to the other)", values: people.map(host), note: "A redirect would take the backup away: if your own domain is down, the Vercel address must still open the app." },
    { where: "Supabase → Authentication → URL Configuration", what: "Site URL", values: [main] },
    { where: "Supabase → Authentication → URL Configuration", what: "Redirect URLs (sign-up confirmation and password emails)", values: each("/**") },
    { where: "Google Cloud → Credentials → your OAuth client", what: "Authorised redirect URIs (YouTube, and Google Drive storage if you use it)", values: [...each("/api/social/youtube/callback"), ...each("/api/google/callback")] },
    { where: "Meta app → Facebook Login for Business → Settings", what: "Valid OAuth Redirect URIs", values: each("/api/social/meta/callback") },
    { where: "Meta app → App settings → Basic", what: "App domains; Privacy Policy, Terms and User data deletion addresses", values: [...people.map(host), `${main}/policy`, `${main}/terms`, `${main}/data-deletion`] },
    { where: "Meta app → Instagram → API setup with Instagram login (only if you use it)", what: "OAuth redirect URIs", values: each("/api/social/instagram/callback") },
    { where: "LinkedIn app → Auth (only if you use LinkedIn)", what: "Authorized redirect URLs", values: each("/api/social/linkedin/callback") },
    { where: "Box app → Configuration (only if you use Box storage)", what: "Redirect URIs", values: each("/api/box/callback") },
    { where: "GitHub → repository → Settings → Secrets and variables → Actions", what: "Secret APP_URL (the workers call it)", values: [backup], note: "Keep the backup address here: the workers then keep running when your own domain is down." },
    { where: "Supabase → database timer (pg_cron)", what: "The address the timer calls (when there is work, at least every half hour)", values: [backup], note: "Keep the backup address. It was stored with private.set_timer_secrets(address, worker password); nothing needs to change." },
  ];
}
