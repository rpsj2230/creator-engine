// Pure helpers for social publishing: platform metadata, the per-platform
// post metadata (YouTube snippet, IG/FB caption) and the stored-token shape.

export type SocialPlatform = "youtube" | "facebook" | "instagram";
export const SOCIAL_PLATFORMS: SocialPlatform[] = ["youtube", "facebook", "instagram"];
export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  youtube: "YouTube",
  facebook: "Facebook Page",
  instagram: "Instagram",
};

export function isSocialPlatform(value: string): value is SocialPlatform {
  return (SOCIAL_PLATFORMS as string[]).includes(value);
}

// Maps a post's platform label (e.g. "YouTube", "Instagram") to an
// auto-publishable platform, or null (e.g. WhatsApp — not covered here).
export function normalizePlatform(label: string): SocialPlatform | null {
  const l = label.toLowerCase();
  if (l.includes("youtube")) return "youtube";
  if (l.includes("instagram")) return "instagram";
  if (l.includes("facebook")) return "facebook";
  return null;
}

// YouTube video resource (snippet + status) from a post.
export function youtubeSnippet(input: { title: string; caption: string; hashtags: string[]; madeForKids?: boolean }): {
  snippet: { title: string; description: string; tags: string[]; categoryId: string };
  status: { privacyStatus: string; selfDeclaredMadeForKids: boolean };
} {
  const tags = input.hashtags.map((h) => h.replace(/^#/, "")).filter(Boolean).slice(0, 15);
  const hashtagLine = input.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  const description = [input.caption, hashtagLine].filter(Boolean).join("\n\n").slice(0, 4900);
  return {
    snippet: { title: (input.title || "Untitled").slice(0, 95), description, tags, categoryId: "28" }, // 28 = Science & Technology
    status: { privacyStatus: "public", selfDeclaredMadeForKids: Boolean(input.madeForKids) },
  };
}

// Instagram / Facebook caption from a post.
export function socialCaption(caption: string, hashtags: string[]): string {
  const tags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return [caption, tags].filter(Boolean).join("\n\n").slice(0, 2100);
}

// OAuth tokens stored (as JSON) in Vault for a connection.
export type SocialTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // epoch seconds
  // When Google will end the whole sign-in (ISO time). It sets one for a
  // project that is still in "Testing": 7 days after the sign-in.
  refreshExpiresAt?: string | null;
};

export function parseTokens(json: string | null): SocialTokens | null {
  if (!json) return null;
  try {
    const t = JSON.parse(json) as SocialTokens;
    return typeof t?.accessToken === "string" && t.accessToken.length > 0 ? t : null;
  } catch {
    return null;
  }
}

export function tokenExpired(tokens: SocialTokens, skewSeconds = 120): boolean {
  return typeof tokens.expiresAt === "number" && tokens.expiresAt - skewSeconds <= Math.floor(Date.now() / 1000);
}
