import { expiryFromGrant, isMetaReconnectError, isReconnectError, META_RECONNECT_MESSAGE, RECONNECT_MESSAGE } from "./health-core";
import "server-only";
import { firstRecord, instagramNeedsRenewal, tokenExpired, type SocialPlatform, type SocialTokens } from "./core";

export const META_VERSION = process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}
export function metaConfigured(): boolean {
  return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
}
// Instagram signed in with its own login: the "Instagram app ID" and
// "Instagram app secret" shown under the app's Instagram use case.
export function instagramConfigured(): boolean {
  return Boolean(process.env.INSTAGRAM_APP_ID && process.env.INSTAGRAM_APP_SECRET);
}
export function linkedinConfigured(): boolean {
  return Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET);
}
export function platformConfigured(platform: SocialPlatform): boolean {
  if (platform === "youtube") return googleConfigured();
  if (platform === "linkedin") return linkedinConfigured();
  if (platform === "instagram") return instagramConfigured() || metaConfigured();
  return metaConfigured();
}

const YT_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl", // needed to upload caption tracks
  "https://www.googleapis.com/auth/yt-analytics.readonly", // how long viewers watch each video (learning from results)
];
// The Facebook sign-in covers the Page. It covers the Page's Instagram
// account too, unless Instagram is connected with its own login, in which
// case the Instagram permissions are not asked for here (the app then does
// not need them added to the Facebook side of the Meta app).
const PAGE_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management"];
const INSTAGRAM_VIA_PAGE_SCOPES = ["instagram_basic", "instagram_content_publish"];
export const metaScopes = (): string[] => (instagramConfigured() ? PAGE_SCOPES : [...PAGE_SCOPES, ...INSTAGRAM_VIA_PAGE_SCOPES]);

// Instagram's own login: publishing to the professional account, no Page needed.
export const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_content_publish"];

// LinkedIn: sign-in (openid, profile) to learn whose profile it is, and the
// self-serve permission to post on that member's behalf.
export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];

// "youtube" authorizes Google; "meta" authorizes Facebook + Instagram
// together; "linkedin" authorizes the member's own LinkedIn profile.
export type OAuthKind = "youtube" | "meta" | "linkedin" | "instagram";
export const OAUTH_KINDS: OAuthKind[] = ["youtube", "meta", "linkedin", "instagram"];
export const isOAuthKind = (value: string): value is OAuthKind => (OAUTH_KINDS as string[]).includes(value);
export function kindConfigured(kind: OAuthKind): boolean {
  if (kind === "youtube") return googleConfigured();
  if (kind === "linkedin") return linkedinConfigured();
  if (kind === "instagram") return instagramConfigured();
  return metaConfigured();
}
// Where the owner is sent to sign in, in words.
export const KIND_SITE: Record<OAuthKind, string> = { youtube: "Google", meta: "Facebook", linkedin: "LinkedIn", instagram: "Instagram" };
export const KIND_KEYS: Record<OAuthKind, [string, string]> = {
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  meta: ["META_APP_ID", "META_APP_SECRET"],
  linkedin: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
  instagram: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
};

// Reading Instagram results needs one more permission, which must first be
// added to the Meta app (else the sign-in page refuses every permission), so
// it is asked for only once the owner says it is there (see the to-do list).
export const INSTAGRAM_INSIGHTS_SCOPE = "instagram_business_manage_insights";
export const INSTAGRAM_VIA_PAGE_INSIGHTS_SCOPE = "instagram_manage_insights";

export function buildAuthUrl(kind: OAuthKind, redirectUri: string, state: string, opts: { insights?: boolean } = {}): string {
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
  if (kind === "instagram") {
    const p = new URLSearchParams({
      client_id: process.env.INSTAGRAM_APP_ID ?? "",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: [...INSTAGRAM_SCOPES, ...(opts.insights ? [INSTAGRAM_INSIGHTS_SCOPE] : [])].join(","),
      state,
    });
    return `https://www.instagram.com/oauth/authorize?${p.toString()}`;
  }
  if (kind === "linkedin") {
    const p = new URLSearchParams({
      response_type: "code",
      client_id: process.env.LINKEDIN_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      state,
      scope: LINKEDIN_SCOPES.join(" "),
    });
    return `https://www.linkedin.com/oauth/v2/authorization?${p.toString()}`;
  }
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...metaScopes(), ...(opts.insights && !instagramConfigured() ? [INSTAGRAM_VIA_PAGE_INSIGHTS_SCOPE] : [])].join(","),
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

  if (kind === "linkedin") return [await exchangeLinkedIn(code, redirectUri)];
  if (kind === "instagram") return [await exchangeInstagram(code, redirectUri)];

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

  // The Page's Instagram account is read only when Instagram is not connected
  // with its own login (then the Instagram permissions are not asked for).
  const viaPage = !instagramConfigured();
  const pages = await j(await fetch(`${GRAPH}/me/accounts?fields=name,access_token${viaPage ? ",instagram_business_account" : ""}&access_token=${encodeURIComponent(userToken)}`));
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
  if (viaPage && page.instagram_business_account?.id) {
    seeds.push({
      platform: "instagram",
      accountName: page.name ?? "Instagram",
      externalId: page.instagram_business_account.id,
      tokens: { accessToken: page.access_token, expiresAt },
    });
  }
  return seeds;
}

// LinkedIn: code -> access token (60 days, no refresh for ordinary apps) ->
// whose profile it is (the OpenID "sub", the member id in urn:li:person:{id}).
async function exchangeLinkedIn(code: string, redirectUri: string, now = new Date()): Promise<ConnectionSeed> {
  const d = await j(
    await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: process.env.LINKEDIN_CLIENT_ID ?? "",
        client_secret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
      }),
    }),
  );
  const accessToken = String(d.access_token ?? "");
  if (!accessToken) throw new Error("LinkedIn returned no access token.");
  const seconds = Number(d.expires_in ?? 60 * 86_400);
  const me = await j(await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${accessToken}` } }));
  const memberId = typeof me.sub === "string" ? me.sub : "";
  if (!memberId) throw new Error("LinkedIn did not say whose profile this is. In the LinkedIn app, add the product “Sign In with LinkedIn using OpenID Connect”, then connect again.");
  const name = typeof me.name === "string" && me.name.trim() ? me.name.trim() : [me.given_name, me.family_name].filter((part) => typeof part === "string" && part).join(" ") || "LinkedIn profile";
  return {
    platform: "linkedin",
    accountName: name,
    externalId: memberId,
    // The sign-in ends when the access token does: there is nothing to renew it with.
    tokens: { accessToken, expiresAt: Math.floor(now.getTime() / 1000) + seconds, refreshExpiresAt: expiryFromGrant(seconds, now) },
  };
}

// Instagram's own login: code -> short-lived token (1 hour) -> long-lived
// token (60 days, renewed by the app) -> the professional account's id
// (user_id, the id used to publish) and username.
const IG_HOST = `https://graph.instagram.com/${META_VERSION}`;
async function exchangeInstagram(code: string, redirectUri: string, now = new Date()): Promise<ConnectionSeed> {
  const short = firstRecord(
    await j(
      await fetch("https://api.instagram.com/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.INSTAGRAM_APP_ID ?? "",
          client_secret: process.env.INSTAGRAM_APP_SECRET ?? "",
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
          code: code.replace(/#_$/, ""),
        }),
      }),
    ),
  );
  if (typeof short.access_token !== "string" || !short.access_token) throw new Error("Instagram returned no access token.");
  const long = firstRecord(
    await j(
      await fetch(
        `https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: process.env.INSTAGRAM_APP_SECRET ?? "", access_token: short.access_token }).toString()}`,
      ),
    ),
  );
  const accessToken = typeof long.access_token === "string" && long.access_token ? long.access_token : short.access_token;
  const seconds = Number(long.expires_in ?? 3600);
  const me = firstRecord(await j(await fetch(`${IG_HOST}/me?fields=user_id,username&access_token=${encodeURIComponent(accessToken)}`)));
  const accountId = String(me.user_id ?? short.user_id ?? "");
  if (!accountId) throw new Error("Instagram did not say which account this is. Check that it is a professional (Creator or Business) account, then connect again.");
  return {
    platform: "instagram",
    accountName: typeof me.username === "string" && me.username ? `@${me.username}` : "Instagram",
    externalId: accountId,
    // No end date to warn about: the app renews the token itself.
    tokens: { accessToken, expiresAt: Math.floor(now.getTime() / 1000) + seconds, refreshExpiresAt: null, login: "instagram" },
  };
}

// Renews an Instagram-login token when it is due (see instagramNeedsRenewal).
// A token that has already run out cannot be renewed: the owner connects again.
async function renewInstagram(tokens: SocialTokens, now = new Date()): Promise<SocialTokens> {
  const res = await fetch(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: tokens.accessToken }).toString()}`);
  const text = await res.text();
  if (!res.ok) {
    if (isMetaReconnectError(text) || res.status === 401) throw new Error(META_RECONNECT_MESSAGE);
    throw new Error(`Instagram did not renew its access: ${text.slice(0, 200)}`);
  }
  const d = firstRecord(JSON.parse(text) as unknown);
  if (typeof d.access_token !== "string" || !d.access_token) return tokens;
  return { ...tokens, accessToken: d.access_token, expiresAt: Math.floor(now.getTime() / 1000) + Number(d.expires_in ?? 60 * 86_400) };
}

// Refreshes a YouTube access token when it is near expiry. Meta long-lived
// tokens are not refreshed here; the owner reconnects when they lapse.
// `force` asks Google even when the access token still has time left, which
// is how a sign-in that was ended or withdrawn is noticed early. A refusal
// that means "sign in again" is reported in words the owner can act on.
export async function refreshIfNeeded(platform: SocialPlatform, tokens: SocialTokens, force = false): Promise<SocialTokens> {
  if (platform === "instagram" && tokens.login === "instagram") {
    if (tokenExpired(tokens, 0)) throw new Error(META_RECONNECT_MESSAGE);
    return instagramNeedsRenewal(tokens) ? renewInstagram(tokens) : tokens;
  }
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
