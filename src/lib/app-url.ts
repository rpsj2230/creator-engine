export const APP_MARKER = "creator-engine";

// Turns what the owner typed into a clean origin such as
// "https://app.example.com": https only, no path, no trailing slash.
export function normalizeAppUrl(input: string): string {
  const raw = input.trim();
  if (!raw) throw new Error("Enter the address, for example https://app.example.com");
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error("That is not a valid web address.");
  }
  if (url.protocol !== "https:") throw new Error("The address must start with https://");
  const host = url.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
  if (isIp || host === "localhost" || !host.includes(".")) throw new Error("Use a public domain name, not a local or numeric address.");
  if (url.username || url.password || url.port) throw new Error("Leave out any user name, password or port.");
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error("The domain contains characters that are not allowed.");
  return `https://${host}`;
}

// Confirms this app really answers at the address before it is saved, so a
// typo or a domain that is not connected yet cannot break jobs and links.
export async function appAnswersAt(origin: string, waitMs = 10_000): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(waitMs), cache: "no-store", redirect: "manual" });
    if (response.status >= 300 && response.status < 400) return { ok: false, reason: "The address redirects somewhere else. Enter the final address." };
    if (!response.ok) return { ok: false, reason: `The address answered with HTTP ${response.status}.` };
    const body = (await response.json().catch(() => null)) as { app?: string } | null;
    if (body?.app !== APP_MARKER) return { ok: false, reason: "Something answers at that address, but it is not this app." };
    return { ok: true };
  } catch {
    return { ok: false, reason: "Nothing answered at that address. Check that the domain is added in Vercel and shows Valid Configuration." };
  }
}

// ------------------------------------------------------------------ the two addresses
// The backup address is kept in the audit log, like other small settings
// that need no table of their own.
export const BACKUP_ACTION = "system.app_backup_url";
