import { expiryFromGrant, isReconnectError, RECONNECT_MESSAGE } from "./health-core";
import "server-only";
import { tokenExpired, type SocialPlatform, type SocialTokens } from "./core";

export const META_VERSION = process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}
export function metaConfigured(): boolean {
  return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
}
export function platformConfigured(platform: SocialPlatform): boolean {
  return platform === "youtube" ? googleConfigured() : metaConfigured();
}

const YT_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl", // needed to upload caption tracks
];
// One Meta consent covers the Facebook Page and its Instagram account.
const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "business_management",
  "instagram_basic",
  "instagram_content_publish",
];

// "youtube" authorizes Google; "meta" authorizes Facebook + Instagram together.
export type OAuthKind = "youtube" | "meta";

export function buildAuthUrl(kind: OAuthKind, redirectUri: string, state: string): string {
  if (kind === "youtube") {
    const p = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: YT_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
  }
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: META_SCOPES.join(","),
    state,
  });
  return `https://www.facebook.com/${META_VERSION}/dialog/oauth?${p.toString()}`;
}

async function j(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!res.ok) throw new Error(text.slice(0, 300));
  return JSON.parse(text) as Record<string, unknown>;
}

export type ConnectionSeed = { platform: SocialPlatform; accountName: string | null; externalId: string | null; tokens: SocialTokens };

// Exchanges the OAuth code and returns one (YouTube) or two (Meta: Facebook +
// Instagram) connections to persist.
export async function exchangeCode(kind: OAuthKind, code: string, redirectUri: string): Promise<ConnectionSeed[]> {
  if (kind === "youtube") {
    const d = await j(
      await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID ?? "",
          client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
          code,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }),
      }),
    );
    const tokens: SocialTokens = {
      accessToken: String(d.access_token),
      refreshToken: d.refresh_token ? String(d.refresh_token) : undefined,
      expiresAt: Math.floor(Date.now() / 1000) + Number(d.expires_in ?? 3600),
      // Present when the Google project is in "Testing": the sign-in ends then.
      refreshExpiresAt: expiryFromGrant(d.refresh_token_expires_in, new Date()),
    };
    let accountName: string | null = null;
    let externalId: string | null = null;
    try {
      const ch = await j(await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${tokens.accessToken}` } }));
      const item = (ch.items as { id?: string; snippet?: { title?: string } }[] | undefined)?.[0];
      externalId = item?.id ?? null;
      accountName = item?.snippet?.title ?? null;
    } catch {
      /* channel lookup is best-effort */
    }
    return [{ platform: "youtube", accountName, externalId, tokens }];
  }

  // Meta: code -> short-lived token -> long-lived token -> page (+ its IG account).
  const short = await j(
    await fetch(
      `${GRAPH}/oauth/access_token?` +
        new URLSearchParams({
          client_id: process.env.META_APP_ID ?? "",
          client_secret: process.env.META_APP_SECRET ?? "",
          redirect_uri: redirectUri,
          code,
        }).toString(),
    ),
  );
  const longLived = await j(
    await fetch(
      `${GRAPH}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: process.env.META_APP_ID ?? "",
          client_secret: process.env.META_APP_SECRET ?? "",
          fb_exchange_token: String(short.access_token),
        }).toString(),
    ),
  );
  const userToken = String(longLived.access_token);
  const expiresAt = Math.floor(Date.now() / 1000) + Number(longLived.expires_in ?? 60 * 24 * 3600);

  const pages = await j(await fetch(`${GRAPH}/me/accounts?fields=name,access_token,instagram_business_account&access_token=${encodeURIComponent(userToken)}`));
  const page = (pages.data as { id?: string; name?: string; access_token?: string; instagram_business_account?: { id?: string } }[] | undefined)?.[0];
  if (!page?.id || !page.access_token) throw new Error("No Facebook Page is available on this account. Create or connect a Page, then try again.");

  const seeds: ConnectionSeed[] = [
    {
      platform: "facebook",
      accountName: page.name ?? "Facebook Page",
      externalId: page.id,
      tokens: { accessToken: page.access_token, expiresAt },
    },
  ];
  if (page.instagram_business_account?.id) {
    seeds.push({
      platform: "instagram",
      accountName: page.name ?? "Instagram",
      externalId: page.instagram_business_account.id,
      tokens: { accessToken: page.access_token, expiresAt },
    });
  }
  return seeds;
}

// Refreshes a YouTube access token when it is near expiry. Meta long-lived
// tokens are not refreshed here; the owner reconnects when they lapse.
// `force` asks Google even when the access token still has time left, which
// is how a sign-in that was ended or withdrawn is noticed early. A refusal
// that means "sign in again" is reported in words the owner can act on.
export async function refreshIfNeeded(platform: SocialPlatform, tokens: SocialTokens, force = false): Promise<SocialTokens> {
  if (platform !== "youtube" || !tokens.refreshToken || (!force && !tokenExpired(tokens))) return tokens;
  let d: Record<string, unknown>;
  try {
    d = await refreshGrant(tokens.refreshToken);
  } catch (error) {
    if (isReconnectError(error instanceof Error ? error.message : "")) throw new Error(RECONNECT_MESSAGE);
    throw error;
  }
  return {
    accessToken: String(d.access_token),
    refreshToken: tokens.refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + Number(d.expires_in ?? 3600),
    refreshExpiresAt: tokens.refreshExpiresAt ?? null,
  };
}

// Tells Google the app no longer wants its access: called when the owner
// disconnects, so the tokens stop working at Google too. Best effort.
export async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function refreshGrant(refreshToken: string): Promise<Record<string, unknown>> {
  return j(
    await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    }),
  );
}
