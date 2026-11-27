// Pure helpers for social publishing: platform metadata, the per-platform
// post metadata (YouTube snippet, IG/FB caption) and the stored-token shape.

export type SocialPlatform = "youtube" | "facebook" | "instagram" | "linkedin";
export const SOCIAL_PLATFORMS: SocialPlatform[] = ["youtube", "facebook", "instagram", "linkedin"];
export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  youtube: "YouTube",
  facebook: "Facebook Page",
  instagram: "Instagram",
  linkedin: "LinkedIn",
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
  if (l.includes("linkedin")) return "linkedin";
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

// ------------------------------------------------------------------ where a post went
// The address of a published post, from the id the service returned, for
// the services whose addresses can be built from it. Instagram's cannot (its
// permalink is asked for when the post is made), so it is null here.
export function postLink(platform: string, externalPostId: string | null | undefined, accountId?: string | null): string | null {
  const id = (externalPostId ?? "").trim();
  if (!id) return null;
  if (platform === "youtube") return /^[\w-]{6,20}$/.test(id) ? `https://youtu.be/${id}` : null;
  if (platform === "facebook") {
    if (!/^[\d_]+$/.test(id)) return null;
    return id.includes("_") || !accountId ? `https://www.facebook.com/${id}` : `https://www.facebook.com/${accountId}/videos/${id}/`;
  }
  if (platform === "linkedin") return /^urn:li:(share|ugcPost|activity):\d+$/.test(id) ? `https://www.linkedin.com/feed/update/${id}/` : null;
  return null;
}

// A channel that takes a carousel and its video gets them as two posts. Once
// the carousel is out, its id is kept with this mark, so a retry after the
// video failed never posts the carousel twice. When both are out, the two ids
// are kept space-separated and the two addresses one per line (carousel first).
export const SLIDES_SENT = "slides:";
export const slidesSentId = (externalPostId: string | null | undefined): string | null => {
  const id = (externalPostId ?? "").trim();
  return id.startsWith(SLIDES_SENT) && id.length > SLIDES_SENT.length ? id.slice(SLIDES_SENT.length) : null;
};

// The public links of a published job, labelled when there are two.
export function postLinks(platform: string, externalPostId: string | null | undefined, postUrl: string | null | undefined, accountId?: string | null): { label: string; url: string }[] {
  const ids = (externalPostId ?? "").replace(SLIDES_SENT, "").trim().split(/\s+/).filter(Boolean);
  const urls = (postUrl ?? "").split(/\n+/).map((u) => u.trim());
  const count = Math.max(ids.length, urls.filter(Boolean).length);
  const links: { label: string; url: string }[] = [];
  for (let i = 0; i < count; i++) {
    const url = urls[i] || postLink(platform, ids[i], accountId);
    if (url) links.push({ label: count === 2 ? (i === 0 ? "Open the carousel" : "Open the video") : "Open the post", url });
  }
  return links;
}

export type PublishJobView = { platform: string; status: string; error?: string | null; scheduled_at?: string | null; post_url?: string | null; external_post_id?: string | null; published_at?: string | null; updated_at?: string | null };

const labelOf = (platform: string): string => (isSocialPlatform(platform) ? PLATFORM_LABEL[platform] : platform);

// One line on where a post has gone: how many of the channels it was
// scheduled for have published it, and which.
export function publishSummary(jobs: PublishJobView[]): { published: number; total: number; tone: "none" | "some" | "all"; text: string } {
  const live = jobs.filter((j) => j.status !== "canceled");
  const done = live.filter((j) => j.status === "published");
  const total = live.length;
  const names = done.map((j) => labelOf(j.platform)).join(", ");
  if (total === 0) return { published: 0, total: 0, tone: "none", text: "Not scheduled to any channel yet." };
  if (done.length === 0) return { published: 0, total, tone: "none", text: `Not published yet: scheduled for ${total} channel${total === 1 ? "" : "s"}.` };
  if (done.length === total) return { published: done.length, total, tone: "all", text: `Published on ${total === 1 ? "its channel" : `all ${total} channels`}: ${names}.` };
  return { published: done.length, total, tone: "some", text: `Published on ${done.length} of ${total} channels: ${names}.` };
}

// A channel is going out right now, or is due within the minute.
export const publishingNow = (jobs: PublishJobView[], now: Date): boolean =>
  jobs.some((j) => j.status === "publishing" || (j.status === "queued" && Boolean(j.scheduled_at) && Date.parse(j.scheduled_at as string) <= now.getTime() + 60_000));

// The moment a post went out: when it was recorded, or the job's last change.
export const publishedAt = (job: PublishJobView): string | null => (job.status === "published" ? (job.published_at ?? job.updated_at ?? null) : null);

// LinkedIn reads a post's text as "little text": these characters mark links,
// mentions and hashtags there, so a literal one must carry a backslash, or
// the post can be cut short or refused.
const LITTLE_RESERVED = /[\\|{}@[\]()<>#*_~]/g;
export const escapeLittleText = (text: string): string => text.replace(LITTLE_RESERVED, (ch) => `\\${ch}`);
// LinkedIn's limit for the text of a post (its widely documented figure).
export const LINKEDIN_TEXT_MAX = 3000;

// A LinkedIn post's text: the caption with every reserved character escaped,
// then the hashtags in LinkedIn's own hashtag form, so they are real hashtags
// and not literal text. The caption is shortened, at a word, to fit.
export function linkedinCommentary(caption: string, hashtags: string[]): string {
  const tags = [...new Set(hashtags.map((h) => h.replace(/^[#＃]+/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean))].slice(0, 10);
  const tagLine = tags.map((tag) => `{hashtag|\\#|${escapeLittleText(tag)}}`).join(" ");
  const room = LINKEDIN_TEXT_MAX - (tagLine ? tagLine.length + 2 : 0);
  let text = caption.trim();
  while (text && escapeLittleText(text).length > room) {
    const cut = text.slice(0, Math.max(0, text.length - Math.max(20, Math.ceil(text.length / 20))));
    const space = cut.lastIndexOf(" ");
    text = `${(space > cut.length / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
    if (text === "…") text = "";
  }
  return [escapeLittleText(text), tagLine].filter(Boolean).join("\n\n");
}

// OAuth tokens stored (as JSON) in Vault for a connection.
export type SocialTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // epoch seconds
  // When Google will end the whole sign-in (ISO time). It sets one for a
  // project that is still in "Testing": 7 days after the sign-in.
  refreshExpiresAt?: string | null;
  // "instagram": an Instagram account signed in with Instagram's own login
  // (no Facebook Page). Its token is used on graph.instagram.com and renewed
  // by the app. Absent: signed in through Facebook.
  login?: "instagram";
};

// Instagram's own login gives a 60-day token that the app may renew once it
// is a day old. It is renewed when less than this many days are left, so a
// publishing run or the six-hourly check always renews it in good time.
export const INSTAGRAM_RENEW_DAYS_LEFT = 45;
export function instagramNeedsRenewal(tokens: SocialTokens, now = new Date()): boolean {
  if (tokens.login !== "instagram" || typeof tokens.expiresAt !== "number") return false;
  const left = tokens.expiresAt - Math.floor(now.getTime() / 1000);
  return left > 0 && left < INSTAGRAM_RENEW_DAYS_LEFT * 86_400;
}

// Instagram's replies sometimes wrap the result in "data": [ ... ] and
// sometimes do not; this reads both.
export function firstRecord(body: unknown): Record<string, unknown> {
  const record = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const data = record.data;
  if (Array.isArray(data) && data[0] && typeof data[0] === "object") return data[0] as Record<string, unknown>;
  return record;
}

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
