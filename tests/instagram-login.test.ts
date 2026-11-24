import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { firstRecord, instagramNeedsRenewal, INSTAGRAM_RENEW_DAYS_LEFT, type SocialTokens } from "@/lib/social/core";
import { META_RECONNECT_MESSAGE } from "@/lib/social/health-core";
import { IG_GRAPH, instagramHost, publishInstagramImages, publishInstagramReel } from "@/lib/social/meta";
import { buildAuthUrl, exchangeCode, INSTAGRAM_SCOPES, kindConfigured, metaScopes, refreshIfNeeded } from "@/lib/social/oauth";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const now = new Date("2026-11-24T12:00:00Z");
const nowSeconds = Math.floor(now.getTime() / 1000);
const days = (n: number) => nowSeconds + n * 86_400;

describe("Instagram's own login", () => {
  it("asks Instagram for only the basic and publishing permissions", () => {
    vi.stubEnv("INSTAGRAM_APP_ID", "ig-app");
    const url = new URL(buildAuthUrl("instagram", "https://app.example/api/social/instagram/callback", "s1"));
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("ig-app");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_content_publish");
    expect(url.searchParams.get("state")).toBe("s1");
    expect(INSTAGRAM_SCOPES).toEqual(["instagram_business_basic", "instagram_business_content_publish"]);
  });

  it("once set up, the Facebook sign-in asks only for the Page", () => {
    vi.stubEnv("INSTAGRAM_APP_ID", "");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "");
    expect(metaScopes()).toContain("instagram_content_publish");
    expect(kindConfigured("instagram")).toBe(false);
    vi.stubEnv("INSTAGRAM_APP_ID", "ig-app");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "ig-secret");
    expect(kindConfigured("instagram")).toBe(true);
    expect(metaScopes()).toEqual(["pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management"]);
  });

  it("exchanges the code for a 60-day token and the account that publishes", async () => {
    vi.stubEnv("INSTAGRAM_APP_ID", "ig-app");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "ig-secret");
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? String(init.body) : "" });
      const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      // Instagram's documented replies: the first two wrapped in "data", one not.
      if (url === "https://api.instagram.com/oauth/access_token") return reply({ data: [{ access_token: "SHORT", user_id: "app-scoped-1", permissions: "instagram_business_basic,instagram_business_content_publish" }] });
      if (url.startsWith("https://graph.instagram.com/access_token?")) return reply({ access_token: "LONG", token_type: "bearer", expires_in: 5_183_944 });
      if (url.includes("/me?fields=user_id,username")) return reply({ data: [{ user_id: "17841400000000001", username: "thenritechie" }] });
      return new Response("{}", { status: 404 });
    });
    const [seed] = await exchangeCode("instagram", "CODE#_", "https://app.example/api/social/instagram/callback");
    expect(seed.platform).toBe("instagram");
    expect(seed.externalId).toBe("17841400000000001");
    expect(seed.accountName).toBe("@thenritechie");
    expect(seed.tokens.accessToken).toBe("LONG");
    expect(seed.tokens.login).toBe("instagram");
    expect(seed.tokens.refreshExpiresAt).toBeNull();
    // The code is sent without the "#_" Instagram adds to it, with the app's own keys.
    const form = new URLSearchParams(calls[0].body);
    expect(Object.fromEntries(form)).toEqual({ client_id: "ig-app", client_secret: "ig-secret", grant_type: "authorization_code", redirect_uri: "https://app.example/api/social/instagram/callback", code: "CODE" });
    expect(calls[1].url).toContain("grant_type=ig_exchange_token");
    expect(calls[2].url.startsWith(`${IG_GRAPH}/me?`)).toBe(true);
  });

  it("is renewed by the app well before its 60 days run out", () => {
    const token = (left: number): SocialTokens => ({ accessToken: "T", expiresAt: days(left), login: "instagram" });
    expect(instagramNeedsRenewal(token(59), now)).toBe(false);
    expect(instagramNeedsRenewal(token(INSTAGRAM_RENEW_DAYS_LEFT - 1), now)).toBe(true);
    expect(instagramNeedsRenewal(token(1), now)).toBe(true);
    // Run out: cannot be renewed. Signed in through Facebook: not this rule.
    expect(instagramNeedsRenewal(token(-1), now)).toBe(false);
    expect(instagramNeedsRenewal({ accessToken: "T", expiresAt: days(1) }, now)).toBe(false);
  });

  it("renews through Instagram's refresh address, and asks to connect again once it has run out", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ access_token: "RENEWED", token_type: "bearer", expires_in: 5_184_000 }), { status: 200 });
    });
    const renewed = await refreshIfNeeded("instagram", { accessToken: "OLD", expiresAt: days(10), login: "instagram" });
    expect(seen[0]).toBe("https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=OLD");
    expect(renewed).toMatchObject({ accessToken: "RENEWED", login: "instagram", expiresAt: nowSeconds + 5_184_000 });
    // Not yet due: left as it is, nothing asked.
    seen.length = 0;
    expect(await refreshIfNeeded("instagram", { accessToken: "OK", expiresAt: days(55), login: "instagram" })).toMatchObject({ accessToken: "OK" });
    expect(seen).toHaveLength(0);
    await expect(refreshIfNeeded("instagram", { accessToken: "GONE", expiresAt: days(-1), login: "instagram" })).rejects.toThrow(META_RECONNECT_MESSAGE);
    vi.useRealTimers();
  });
});

describe("publishing with Instagram's own login", () => {
  it("sends the same requests to Instagram's host", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = String(input);
      urls.push(url);
      return new Response(JSON.stringify(url.includes("fields=status_code") ? { status_code: "FINISHED" } : { id: `id-${urls.length}` }), { status: 200 });
    });
    expect(instagramHost("instagram")).toBe(IG_GRAPH);
    await publishInstagramReel({ igUserId: "IG", token: "T", videoUrl: "https://x/v.mp4", caption: "c", pollMs: 1, timeoutMs: 1000, graph: IG_GRAPH });
    await publishInstagramImages({ igUserId: "IG", token: "T", imageUrls: ["https://x/1.png", "https://x/2.png"], caption: "c", pollMs: 1, timeoutMs: 1000, graph: IG_GRAPH });
    expect(urls.length).toBeGreaterThan(5);
    expect(urls.every((url) => url.startsWith("https://graph.instagram.com/"))).toBe(true);
  });

  it("reads replies wrapped in data or not", () => {
    expect(firstRecord({ data: [{ a: 1 }] })).toEqual({ a: 1 });
    expect(firstRecord({ a: 2 })).toEqual({ a: 2 });
    expect(firstRecord(null)).toEqual({});
  });
});
