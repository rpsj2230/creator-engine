// The app's own public address, for links that leave the app (a YouTube
// description, a page anyone may open): the owner's setting, else the
// production domain Vercel reports (its shortest custom domain).
export function publicBaseUrl(env: Record<string, string | undefined> = process.env): string | null {
  const set = (env.NEXT_PUBLIC_APP_URL || env.APP_URL || "").trim();
  if (/^https:\/\//.test(set)) return set.replace(/\/+$/, "");
  const host = (env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();
  return host ? `https://${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : null;
}
