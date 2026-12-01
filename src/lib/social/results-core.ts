// Learning from results: how long viewers stay with each published video (and
// how many like, share and save it), read from YouTube and Instagram, turned
// into what works for this channel: the openings that held viewers longest,
// the ones that lost them, the hook styles, topics, series and lengths that do
// best. That summary goes to everyone who plans or writes (the app's AI, and
// the ChatGPT prompts), so the next posts follow what this audience watches.
// Pure and tested; results.ts fetches and stores.

export const RESULTS_ACTION = "content.results";
// What a platform said it cannot share yet, and why (shown in the to-do list).
export const RESULTS_STATUS_ACTION = "content.results_status";

export type ResultPlatform = "youtube" | "instagram";
export type PostResult = {
  platform: ResultPlatform;
  views: number;
  // Share of the video watched on average (0 to 100; a looping Short can pass 100).
  watchedPct: number | null;
  // Average seconds watched.
  watchedSeconds: number | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------------------------------------------------------------- YouTube
export function youtubeAnalyticsUrl(videoIds: string[], startDate: string, endDate: string): string {
  const q = new URLSearchParams({
    ids: "channel==MINE",
    startDate,
    endDate,
    metrics: "views,averageViewDuration,averageViewPercentage,likes,comments,shares",
    dimensions: "video",
    filters: `video==${videoIds.slice(0, 200).join(",")}`,
    maxResults: "200",
    sort: "-views",
  });
  return `https://youtubeanalytics.googleapis.com/v2/reports?${q.toString()}`;
}

// The Analytics answer: one row per video, columns named in columnHeaders.
export function parseYouTubeAnalytics(json: unknown): Map<string, PostResult> {
  const out = new Map<string, PostResult>();
  const body = (json ?? {}) as { columnHeaders?: { name?: unknown }[]; rows?: unknown[][] };
  const names = (body.columnHeaders ?? []).map((h) => String(h?.name ?? ""));
  const at = (name: string) => names.indexOf(name);
  for (const row of Array.isArray(body.rows) ? body.rows : []) {
    if (!Array.isArray(row)) continue;
    const id = String(row[at("video")] ?? "");
    if (!id) continue;
    const pct = at("averageViewPercentage") >= 0 ? num(row[at("averageViewPercentage")]) : NaN;
    const secs = at("averageViewDuration") >= 0 ? num(row[at("averageViewDuration")]) : NaN;
    out.set(id, {
      platform: "youtube",
      views: num(row[at("views")]),
      watchedPct: Number.isFinite(pct) && pct > 0 ? Math.round(pct * 10) / 10 : null,
      watchedSeconds: Number.isFinite(secs) && secs > 0 ? Math.round(secs * 10) / 10 : null,
      likes: num(row[at("likes")]),
      comments: num(row[at("comments")]),
      shares: num(row[at("shares")]),
      saves: 0,
    });
  }
  return out;
}

// The plain statistics (views, likes, comments), which need no Analytics
// access: used until Analytics answers.
export const youtubeStatsUrl = (videoIds: string[]): string => `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${videoIds.slice(0, 50).map(encodeURIComponent).join(",")}`;
export function parseYouTubeStats(json: unknown): Map<string, PostResult> {
  const out = new Map<string, PostResult>();
  for (const item of ((json ?? {}) as { items?: unknown[] }).items ?? []) {
    const v = (item ?? {}) as { id?: unknown; statistics?: Record<string, unknown> };
    if (typeof v.id !== "string") continue;
    const s = v.statistics ?? {};
    out.set(v.id, { platform: "youtube", views: num(s.viewCount), watchedPct: null, watchedSeconds: null, likes: num(s.likeCount), comments: num(s.commentCount), shares: 0, saves: 0 });
  }
  return out;
}

// The smallest YouTube Analytics request (the channel's views over a few
// days, no video needed): the owner's "Check now" after switching the API on.
export function youtubeChannelProbeUrl(startDate: string, endDate: string): string {
  const q = new URLSearchParams({ ids: "channel==MINE", startDate, endDate, metrics: "views" });
  return `https://youtubeanalytics.googleapis.com/v2/reports?${q.toString()}`;
}

// Why YouTube refused, in the owner's terms: the Analytics API not switched
// on in Google Cloud, or the sign-in lacking the permission.
export function youtubeRefusal(status: number, body: string): "api-off" | "reconnect" | null {
  if (status !== 403 && status !== 401) return null;
  if (/accessNotConfigured|has not been used|is disabled|SERVICE_DISABLED/i.test(body)) return "api-off";
  if (/insufficient|scope|permission/i.test(body) || status === 401) return "reconnect";
  return null;
}

// ---------------------------------------------------------------- Instagram
export const INSTAGRAM_VIDEO_METRICS = "views,reach,likes,comments,shares,saved,ig_reels_avg_watch_time";
export const INSTAGRAM_POST_METRICS = "reach,likes,comments,shares,saved";
export const instagramInsightsUrl = (host: string, mediaId: string, metrics: string = INSTAGRAM_VIDEO_METRICS): string => `${host}/${encodeURIComponent(mediaId)}/insights?metric=${metrics}`;

// Instagram's answer: { data: [{ name, values: [{ value }] } or { total_value: { value } }] }.
// The average watch time comes in milliseconds.
export function parseInstagramInsights(json: unknown, videoSeconds: number | null): PostResult {
  const data = ((json ?? {}) as { data?: unknown[] }).data ?? [];
  const value = (name: string): number => {
    const m = data.find((d) => (d as { name?: unknown })?.name === name) as { values?: { value?: unknown }[]; total_value?: { value?: unknown } } | undefined;
    return num(m?.total_value?.value ?? m?.values?.[0]?.value);
  };
  const raw = value("ig_reels_avg_watch_time");
  const watchedSeconds = raw > 0 ? Math.round((raw > 300 ? raw / 1000 : raw) * 10) / 10 : null;
  const watchedPct = watchedSeconds && videoSeconds && videoSeconds > 0 ? Math.round((watchedSeconds / videoSeconds) * 1000) / 10 : null;
  return { platform: "instagram", views: value("views") || value("reach"), watchedPct, watchedSeconds, likes: value("likes"), comments: value("comments"), shares: value("shares"), saves: value("saved") };
}

// Whether Instagram refused for want of the insights permission.
export const instagramNeedsPermission = (status: number, body: string): boolean => (status === 400 || status === 403) && /permission|\(#10\)|\(#200\)|OAuthException.*insights|manage_insights/i.test(body);

// ---------------------------------------------------------------- learning
// The style of an opening line, by the hook formulas the writers use.
const STYLES: [string, RegExp][] = [
  ["Stop doing X, start doing Y", /^\s*stop\b|\bstop\b[^.?!]*\bstart\b/i],
  ["Nobody tells you", /\b(nobody|no one)\s+(tells|told|talks)\b/i],
  ["Myth or common belief", /\beveryone (says|thinks)\b|\bmyth\b|\bnot that simple\b|\bactually\b/i],
  ["Common mistake", /\b(wrong|mistakes?)\b/i],
  ["Cost of ignoring", /\bcost(s|ing)? you\b|\bquietly\b|\blosing\b/i],
  ["Number or list", /^\s*(\d+|two|three|four|five|six|seven|eight|nine|ten)\b|\b\d+\s+(things|ways|steps|rules|mistakes|signs)\b/i],
  ["If you are…", /^\s*if you\b/i],
  ["This or that", /\b(vs\.?|versus)\b|\bor\b[^.?!]*\?\s*$/i],
  ["Explained simply", /\bexplained\b|\bin (under )?(a|one|60|sixty) (minute|seconds)\b/i],
  ["Before and after", /\bused to\b/i],
  ["Why question", /^\s*why\b/i],
  ["Question", /\?\s*$/],
  ["Surprising fact", /\d/],
];
export function hookStyle(hook: string): string {
  const h = hook.replace(/\s+/g, " ").trim();
  for (const [name, re] of STYLES) if (re.test(h)) return name;
  return "Bold statement";
}

export type ResultPost = {
  id: string;
  title: string;
  hook: string;
  pillar: string | null;
  format: string;
  series?: string | null;
  seconds: number | null;
  publishedAt: string | null;
  results: PostResult[];
};

export type Learning = {
  posts: number;
  withWatchTime: number;
  ready: boolean;
  top: { title: string; hook: string; watched: number | null; views: number; score: number }[];
  weak: { title: string; hook: string; watched: number | null; views: number; score: number }[];
  styles: { name: string; score: number; n: number }[];
  pillars: { name: string; score: number; n: number }[];
  series: { name: string; score: number; n: number }[];
  bestLength: string | null;
};

// At least this many posts with results before anything is concluded.
export const MIN_POSTS = 5;

// Each post's score (0 to 100) within its own platform: mostly how much of it
// was watched, then how many engaged (likes, comments, shares, saves per
// view), then how many viewed. Ranks, not raw numbers, so a channel's size
// and a platform's way of counting do not tilt it.
export function scoreResults(posts: ResultPost[]): Map<string, number> {
  const byPlatform = new Map<ResultPlatform, { id: string; r: PostResult }[]>();
  for (const p of posts) for (const r of p.results) byPlatform.set(r.platform, [...(byPlatform.get(r.platform) ?? []), { id: p.id, r }]);
  const sums = new Map<string, { total: number; n: number }>();
  for (const list of byPlatform.values()) {
    if (list.length < 2) continue;
    const rank = (value: (x: PostResult) => number | null) => {
      const known = list.filter((x) => value(x.r) !== null).sort((a, b) => (value(a.r) as number) - (value(b.r) as number));
      const out = new Map<string, number>();
      known.forEach((x, i) => out.set(x.id, known.length === 1 ? 0.5 : i / (known.length - 1)));
      return out;
    };
    const watched = rank((r) => r.watchedPct);
    const engaged = rank((r) => (r.views > 0 ? (r.likes + r.comments + 2 * r.shares + 2 * r.saves) / r.views : null));
    const views = rank((r) => r.views);
    for (const { id } of list) {
      const w = watched.get(id);
      const parts: [number, number][] = [[w ?? NaN, 0.6], [engaged.get(id) ?? NaN, 0.25], [views.get(id) ?? NaN, 0.15]].filter(([v]) => Number.isFinite(v)) as [number, number][];
      if (parts.length === 0) continue;
      const weight = parts.reduce((s, [, k]) => s + k, 0);
      const score = (parts.reduce((s, [v, k]) => s + v * k, 0) / weight) * 100;
      const cur = sums.get(id) ?? { total: 0, n: 0 };
      sums.set(id, { total: cur.total + score, n: cur.n + 1 });
    }
  }
  return new Map([...sums].map(([id, s]) => [id, Math.round(s.total / s.n)]));
}

const watchedOf = (p: ResultPost): number | null => {
  const known = p.results.map((r) => r.watchedPct).filter((v): v is number => v !== null);
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null;
};
const viewsOf = (p: ResultPost) => p.results.reduce((s, r) => s + r.views, 0);

function groups(posts: ResultPost[], scores: Map<string, number>, key: (p: ResultPost) => string | null): { name: string; score: number; n: number }[] {
  const by = new Map<string, number[]>();
  for (const p of posts) {
    const k = key(p);
    const s = scores.get(p.id);
    if (!k || s === undefined) continue;
    by.set(k, [...(by.get(k) ?? []), s]);
  }
  return [...by]
    .filter(([, list]) => list.length >= 2)
    .map(([name, list]) => ({ name, score: Math.round(list.reduce((a, b) => a + b, 0) / list.length), n: list.length }))
    .sort((a, b) => b.score - a.score);
}

const LENGTHS: [string, number, number][] = [
  ["under 35 seconds", 0, 35],
  ["35 to 45 seconds", 35, 45],
  ["45 to 60 seconds", 45, 60],
  ["60 to 90 seconds", 60, 90],
  ["over 90 seconds", 90, Infinity],
];

export function learnFromResults(posts: ResultPost[]): Learning {
  const scored = posts.filter((p) => p.results.length > 0);
  const scores = scoreResults(scored);
  const ranked = scored.filter((p) => scores.has(p.id)).sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0));
  const view = (p: ResultPost) => ({ title: p.title, hook: p.hook, watched: watchedOf(p), views: viewsOf(p), score: scores.get(p.id) ?? 0 });
  const shorts = ranked.filter((p) => p.format !== "long_video" && p.seconds);
  const lengths = groups(shorts, scores, (p) => LENGTHS.find(([, lo, hi]) => (p.seconds as number) >= lo && (p.seconds as number) < hi)?.[0] ?? null);
  return {
    posts: ranked.length,
    withWatchTime: ranked.filter((p) => watchedOf(p) !== null).length,
    ready: ranked.length >= MIN_POSTS,
    top: ranked.slice(0, 5).map(view),
    weak: ranked.length >= 8 ? ranked.slice(-3).reverse().map(view) : [],
    styles: groups(ranked, scores, (p) => (p.hook ? hookStyle(p.hook) : null)),
    pillars: groups(ranked, scores, (p) => p.pillar),
    series: groups(ranked, scores, (p) => p.series ?? null),
    bestLength: lengths[0]?.name ?? null,
  };
}

// The summary every planner and writer is given. Empty until there are enough results.
export function resultsBrief(l: Learning): string {
  if (!l.ready) return "";
  const pct = (v: number | null) => (v === null ? "" : `, ${v}% watched on average`);
  const lines = [
    `WHAT THIS AUDIENCE WATCHES (from the YouTube and Instagram results of the last ${l.posts} published posts; follow these patterns, never copy the hooks word for word):`,
    "Openings that held viewers best:",
    ...l.top.map((t) => `- “${t.hook.slice(0, 140)}” (${t.title.slice(0, 70)}${pct(t.watched)})`),
  ];
  if (l.weak.length) lines.push("Openings that lost viewers early (avoid their pattern):", ...l.weak.map((t) => `- “${t.hook.slice(0, 140)}”${pct(t.watched)}`));
  const top3 = (list: { name: string; score: number; n: number }[]) => list.slice(0, 3).map((g) => `${g.name} (${g.score}/100 over ${g.n} posts)`).join("; ");
  if (l.styles.length >= 2) lines.push(`Hook styles that work best here: ${top3(l.styles)}. Weakest: ${l.styles[l.styles.length - 1].name}.`);
  if (l.pillars.length >= 2) lines.push(`Topics viewers stay for: ${top3(l.pillars)}. Weakest: ${l.pillars[l.pillars.length - 1].name}.`);
  if (l.series.length >= 1) lines.push(`Series that bring viewers back: ${top3(l.series)}.`);
  if (l.bestLength) lines.push(`Short videos of ${l.bestLength} were watched furthest.`);
  return lines.join("\n");
}
