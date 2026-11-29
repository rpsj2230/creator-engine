// Free stock photographs for scenes, used when an AI picture cannot be had
// (the free daily allowance is used up, or AI pictures are not set up). A
// scene is searched for by what it shows, and a tall photograph is fitted to
// the frame like any other picture.
//
// Four sources, in this order when they are available:
//   Pexels      free with a key the owner adds (PEXELS_API_KEY)
//   Pixabay     free with a key the owner adds (PIXABAY_API_KEY)
//   Openverse   needs no key or account: public-domain photographs only
//               (CC0 and public-domain mark), which may be used without credit
//   Wikimedia   Commons, needs no key: public-domain and CC0 files only
//
// Searches are made by the app's server, which keeps each answer for a day
// (Pixabay asks for that, and it spares every library repeated questions), and
// by the worker itself when the app cannot be reached.
//
// No server-only imports: this runs in the render worker too.

export type StockSource = "pexels" | "pixabay" | "openverse" | "wikimedia";
// about: what the library says the file shows (tags, title, page address),
// checked against the Brand Kit's blocked visual words before use.
export type StockPhoto = { id: string; url: string; source: StockSource; credit: string; about?: string };

const AGENT = "creator-engine-worker/1.0 (video scene pictures)";

// Short searches for each kind of scene, in order of preference. They were
// chosen by trying them against the catalogue: longer, more exact phrases
// find nothing, and each of these returns many tall, modern photographs.
const TOPICS: [RegExp, string[]][] = [
  [/\b(inbox|e-?mails?|newsletter|messages?)\b/i, ["working laptop", "laptop office"]],
  [/\b(calendar|meetings?|schedule|planner|week(ly)?|deadline|focus time)\b/i, ["notebook", "desk"]],
  [/\b(team|colleagues?|manager|boss|hiring|interview|office)\b/i, ["business people", "laptop office"]],
  [/\b(money|salary|savings?|invest(ing|ment)?s?|bank|remit(tance)?|tax(es)?|budget|rupees?|dollars?|expenses?|rent|loan)\b/i, ["money", "notebook"]],
  [/\b(family|parents?|mother|father|kids?|children|home|festival|diwali|wedding)\b/i, ["family", "smartphone"]],
  [/\b(singapore|hdb|mrt|city|skyline|commute)\b/i, ["city skyline", "travel"]],
  [/\b(flight|airport|travel(ling)?|visa|passport|abroad|immigration|relocat\w*|moving)\b/i, ["airport", "travel"]],
  [/\b(food|cook(ing)?|kitchen|chai|tea|meal|grocer\w*)\b/i, ["food", "coffee cup"]],
  [/\b(learn(ing)?|course|stud(y|ying)|skills?|career|certificat\w*|exam)\b/i, ["notebook", "working laptop"]],
  [/\b(phone|apps?|notifications?|whatsapp|social media)\b/i, ["smartphone", "working laptop"]],
  [/\b(ai|agents?|automat\w*|bots?|workflows?|prompts?|models?|tools?|software|code|coding|tech|data|spreadsheets?|reports?)\b/i, ["laptop office", "working laptop", "desk"]],
];
// Used when a scene names nothing above; rotated so neighbouring scenes differ.
const GENERAL = ["working laptop", "desk", "notebook", "coffee cup", "business people", "laptop office"];

// Specific stock-video searches for what this brand's scenes talk about
// (Singapore, NRI life, money, work, AI), so a sentence about the MRT gets
// an MRT clip, not a skyline. Video libraries find these longer phrases;
// the short TOPICS above stay for photographs. Checked in this order; a
// sentence can match several, the first ones it mentions come first.
const FOOTAGE: [RegExp, string[]][] = [
  [/\b(mrt|metro|subway|train)\b/i, ["singapore mrt train", "commuters subway train"]],
  [/\b(bus(es)?|commut\w*|traffic)\b/i, ["city bus commute", "morning commute city"]],
  [/\b(hdb|flat|apartments?|condo|rent(al|ing)?|landlord|tenancy|room)\b/i, ["apartment building singapore", "apartment keys handover"]],
  [/\b(hawker|food court|kopitiam)\b/i, ["hawker centre food", "street food stall"]],
  [/\b(marina bay|skyline|cbd|downtown)\b/i, ["marina bay skyline", "city skyline night"]],
  [/\b(little india|serangoon)\b/i, ["little india singapore street", "indian street market"]],
  [/\b(gardens by the bay|park|nature|weekend)\b/i, ["gardens by the bay", "city park walk"]],
  [/\b(diwali|deepavali|diya)\b/i, ["diwali lights", "diya lamps festival"]],
  [/\b(holi)\b/i, ["holi colours festival"]],
  [/\b(chinese new year|lunar new year|red packets?|ang pao)\b/i, ["chinese new year lanterns", "red envelope gift"]],
  [/\b(christmas|orchard road)\b/i, ["christmas lights street", "orchard road shopping"]],
  [/\b(scams?|fraud|fake|red flags?|phishing)\b/i, ["suspicious phone call", "phone scam warning"]],
  [/\b(remit\w*|send(ing)? money|money transfer|transfer money|exchange rate|forex)\b/i, ["sending money phone app", "currency exchange"]],
  [/\b(salary|payslip|pay ?check|bonus|raise|increment)\b/i, ["counting money", "payslip document"]],
  [/\b(tax(es)?|itr|filing|returns?)\b/i, ["tax forms calculator", "filling forms desk"]],
  [/\b(savings?|invest\w*|stocks?|mutual funds?|portfolio|cpf|retirement)\b/i, ["stock market chart", "saving coins jar"]],
  [/\b(bank|card|payment|loan|budget|expenses?|bills?|cost of living|prices?)\b/i, ["card payment shop", "budget planning notebook"]],
  [/\b(interviews?|job offers?|recruiters?|hiring|cv|resume|linkedin|job (hunt|search|ads?))\b/i, ["job interview", "resume on desk"]],
  [/\b(visa|work pass|employment pass|passport|immigration|permanent residen\w*|\bpr\b)\b/i, ["passport stamp", "visa application form"]],
  [/\b(airport|flights?|flying|plane|boarding|changi)\b/i, ["airport departure hall", "airplane window view"]],
  [/\b(moving|relocat\w*|packing|suitcase|first (week|month|year))\b/i, ["packing suitcase", "moving boxes new home"]],
  [/\b(video calls?|calls? home|parents?|mother|father|mum|dad|family)\b/i, ["family video call laptop", "indian family home"]],
  [/\b(kids?|children|school|daughter|son)\b/i, ["children going to school", "child studying at home"]],
  [/\b(friends?|community|lonely|loneliness|circle|meetups?)\b/i, ["friends having coffee", "community gathering"]],
  [/\b(chai|tea|cook(ing)?|kitchen|recipe|meals?|dinner|lunch|grocer\w*)\b/i, ["making chai tea", "indian cooking kitchen"]],
  [/\b(gym|fitness|run(ning)?|walk(ing)?|health|doctor|clinic|hospital|insurance)\b/i, ["jogging city park", "doctor consultation"]],
  [/\b(rain|weather|heat|humid\w*|monsoon)\b/i, ["tropical rain city", "hot sunny street"]],
  [/\b(meetings?|team|colleagues?|manager|boss|office culture|workplace)\b/i, ["team meeting office", "colleagues discussing laptop"]],
  [/\b(e-?mails?|inbox|newsletter)\b/i, ["email inbox laptop", "typing email"]],
  [/\b(calendar|schedule|planner|plan(ning)?|deadline|to-?do)\b/i, ["calendar planning", "writing to do list"]],
  [/\b(notes?|notebook|journal|writing)\b/i, ["writing notes notebook", "handwriting journal"]],
  [/\b(learn(ing)?|course|stud(y|ying)|skills?|certificat\w*|exam|tutorial)\b/i, ["student studying laptop", "online course laptop"]],
  [/\b(whatsapp|messages?|texts?|chat(ting)?|phone|smartphone|apps?|notifications?)\b/i, ["texting on smartphone", "phone notifications"]],
  [/\b(hindi|translat\w*|language|voice notes?|speech)\b/i, ["person recording voice note", "speaking into phone"]],
  [/\b(photos?|images?|camera|scan\w*|documents?|pdf|receipts?)\b/i, ["scanning document phone", "taking photo of document"]],
  [/\b(spreadsheets?|excel|data|reports?|charts?|dashboards?)\b/i, ["spreadsheet on screen", "data dashboard screen"]],
  [/\b(code|coding|developer|programm\w*|api|software)\b/i, ["coding on laptop", "developer screen code"]],
  [/\b(agents?|automat\w*|workflows?|bots?|tools?)\b/i, ["workflow on computer screen", "typing on laptop close up"]],
  [/\b(ai|chatgpt|gemini|claude|copilot|llm|models?|prompts?|chatbots?)\b/i, ["ai chatbot on screen", "person using ai on laptop"]],
  [/\b(security|password|privacy|hack\w*|accounts?)\b/i, ["password login screen", "cyber security laptop"]],
];

// The stock-video searches for a scene, best first: the specific subjects
// the sentence mentions (in the order it mentions them), then the general
// ones. Rotated by the scene's place, so neighbouring scenes differ.
export function footageQueries(text: string, index = 0): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  const hits = FOOTAGE.map(([pattern, queries]) => ({ at: t.search(pattern), queries })).filter((h) => h.at >= 0).sort((a, b) => a.at - b.at);
  const specific = hits.slice(0, 2).flatMap((h) => [h.queries[index % h.queries.length], ...h.queries.filter((_, k) => k !== index % h.queries.length)]);
  return [...new Set([...specific, ...stockQueries(text, index)])];
}

// The searches to try for a scene, best first, from its caption.
export function stockQueries(caption: string, index = 0): string[] {
  const text = caption.replace(/\s+/g, " ").trim();
  const general = GENERAL[index % GENERAL.length];
  for (const [pattern, queries] of TOPICS) {
    if (pattern.test(text)) return [...new Set([queries[index % queries.length], queries[(index + 1) % queries.length], general])];
  }
  return [...new Set([general, GENERAL[(index + 1) % GENERAL.length]])];
}

// ------------------------------------------------------------------ Openverse
export function openverseSearchUrl(query: string): string {
  // One source of modern stock photography is asked for. Without it the
  // public-domain catalogue also returns old prints and snapshots, which do
  // not suit a video.
  const q = new URLSearchParams({ q: query, license: "cc0,pdm", aspect_ratio: "tall", source: "stocksnap", page_size: "20", mature: "false" });
  return `https://api.openverse.org/v1/images/?${q.toString()}`;
}

// Only public-domain photographs that are tall enough and large enough to
// fill a vertical frame. The file is taken through Openverse's own address,
// which serves it at full size (the original sites often refuse downloads).
export function parseOpenverse(json: unknown): StockPhoto[] {
  const results = (json as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  const out: StockPhoto[] = [];
  for (const raw of results) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const license = String(r.license ?? "").toLowerCase();
    const width = Number(r.width);
    const height = Number(r.height);
    const thumb = typeof r.thumbnail === "string" ? r.thumbnail : "";
    if ((license !== "cc0" && license !== "pdm") || r.mature === true) continue;
    if (!/^https:\/\/api\.openverse\.org\/v1\/images\/[0-9a-f-]{36}\/thumb\/?$/.test(thumb)) continue;
    if (!(width >= 800 && height >= 1000 && height >= width * 1.15)) continue;
    const creator = String(r.creator ?? "").trim();
    out.push({ id: `openverse:${String(r.id)}`, url: `${thumb}?full_size=true`, source: "openverse", credit: `${creator ? `Photo by ${creator.slice(0, 60)}` : "Photo"}, public domain (via Openverse)`, ...about(describe(r.title, r.tags, r.foreign_landing_url)) });
  }
  return out;
}

// ------------------------------------------------------------------ Pexels
// `wide`: for a landscape frame (a long YouTube video); otherwise vertical.
export function pexelsSearchUrl(query: string, wide = false): string {
  const q = new URLSearchParams({ query, orientation: wide ? "landscape" : "portrait", per_page: "20" });
  return `https://api.pexels.com/v1/search?${q.toString()}`;
}

export function parsePexels(json: unknown, wide = false): StockPhoto[] {
  const photos = (json as { photos?: unknown[] } | null)?.photos;
  if (!Array.isArray(photos)) return [];
  const out: StockPhoto[] = [];
  for (const raw of photos) {
    const p = (raw ?? {}) as { id?: unknown; photographer?: unknown; src?: Record<string, unknown>; alt?: unknown; url?: unknown };
    // "portrait" is the photograph cut to 800 by 1200; "large2x" the whole photograph (for a wide frame).
    const url = !wide && typeof p.src?.portrait === "string" ? p.src.portrait : typeof p.src?.large2x === "string" ? p.src.large2x : "";
    if (!/^https:\/\/images\.pexels\.com\//.test(url)) continue;
    const by = String(p.photographer ?? "").trim();
    out.push({ id: `pexels:${String(p.id)}`, url, source: "pexels", credit: `${by ? `Photo by ${by.slice(0, 60)}` : "Photo"} on Pexels`, ...about(describe(p.alt, p.url)) });
  }
  return out;
}

// ------------------------------------------------------------- Pexels video
// Real stock footage: free to use, no credit required (Pexels licence). A
// vertical file of 720 to 1080 pixels wide is chosen, so downloads stay small.
export type StockVideo = { id: string; url: string; width: number; height: number; seconds: number; credit: string; source?: "pexels" | "pixabay" | "coverr"; about?: string; thumb?: string };

// A still of the clip, for the owner's clip library (the library's own image).
const thumbOf = (v: unknown): { thumb?: string } => (typeof v === "string" && /^https:\/\//.test(v) ? { thumb: v.slice(0, 600) } : {});

// Only a non-empty description is kept on a result.
const about = (text: string): { about?: string } => (text ? { about: text } : {});

// The words a library gives for a file, joined (strings, lists of strings or
// of { name } / { title } objects).
export function describe(...parts: unknown[]): string {
  const words = (v: unknown): string[] =>
    typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap((x) => (x && typeof x === "object" ? [String((x as { name?: unknown; title?: unknown }).name ?? (x as { title?: unknown }).title ?? "")] : [String(x ?? "")])) : [];
  return parts.flatMap(words).join(" ").replace(/\s+/g, " ").trim().slice(0, 600);
}

export function pexelsVideoSearchUrl(query: string, wide = false): string {
  const q = new URLSearchParams({ query, orientation: wide ? "landscape" : "portrait", size: "medium", per_page: "15" });
  return `https://api.pexels.com/videos/search?${q.toString()}`;
}

// Only the libraries' own video addresses are downloaded.
export const isStockVideoUrl = (url: string): boolean => /^https:\/\/(videos\.pexels\.com|cdn\.pixabay\.com|([a-z0-9-]+\.)*coverr\.co)\//.test(url);

export function parsePexelsVideos(json: unknown, wide = false): StockVideo[] {
  const videos = (json as { videos?: unknown[] } | null)?.videos;
  if (!Array.isArray(videos)) return [];
  const out: StockVideo[] = [];
  for (const raw of videos) {
    const v = (raw ?? {}) as { id?: unknown; duration?: unknown; user?: { name?: unknown }; video_files?: unknown[]; url?: unknown; tags?: unknown; image?: unknown };
    const files = (Array.isArray(v.video_files) ? v.video_files : [])
      .map((f) => (f ?? {}) as { link?: unknown; width?: unknown; height?: unknown; file_type?: unknown })
      .filter((f) => typeof f.link === "string" && isStockVideoUrl(f.link) && f.file_type === "video/mp4" && (wide ? Number(f.width) > Number(f.height) : Number(f.height) > Number(f.width)))
      .map((f) => ({ url: String(f.link), width: Number(f.width), height: Number(f.height) }));
    // The smallest file that is still sharp (720 or more on its short side), else the largest.
    const side = (f: { width: number; height: number }) => Math.min(f.width, f.height);
    const sharp = files.filter((f) => side(f) >= 720 && side(f) <= 1440).sort((a, b) => side(a) - side(b))[0] ?? files.sort((a, b) => side(b) - side(a))[0];
    if (!sharp) continue;
    const by = String(v.user?.name ?? "").trim();
    out.push({ id: `pexels-video:${String(v.id)}`, url: sharp.url, width: sharp.width, height: sharp.height, seconds: Number(v.duration) || 0, credit: `${by ? `Video by ${by.slice(0, 60)}` : "Video"} on Pexels`, source: "pexels", ...about(describe(v.url, v.tags)), ...thumbOf(v.image) });
  }
  return out;
}

// --------------------------------------------------------------- Pixabay video
// Free to use, also commercially, with no credit required (Pixabay licence).
// Answers must be kept for 24 hours (the app's search does). Most clips are
// landscape; the video maker crops the middle to vertical, so the sharpest
// file that is not huge is chosen.
export function pixabayVideoSearchUrl(query: string, key: string): string {
  const q = new URLSearchParams({ key, q: query.slice(0, 100), video_type: "film", safesearch: "true", per_page: "20" });
  return `https://pixabay.com/api/videos/?${q.toString()}`;
}

export function parsePixabayVideos(json: unknown, wide = false): StockVideo[] {
  const hits = (json as { hits?: unknown[] } | null)?.hits;
  if (!Array.isArray(hits)) return [];
  const out: StockVideo[] = [];
  for (const raw of hits) {
    const h = (raw ?? {}) as { id?: unknown; duration?: unknown; user?: unknown; tags?: unknown; pageURL?: unknown; videos?: Record<string, { url?: unknown; width?: unknown; height?: unknown; size?: unknown; thumbnail?: unknown } | undefined> };
    const sizes = ["large", "medium", "small"].map((k) => h.videos?.[k]).filter((f): f is { url: string; width: number; height: number; size: number } => Boolean(f && typeof f.url === "string" && f.url && isStockVideoUrl(f.url))).map((f) => ({ url: String(f.url), width: Number(f.width), height: Number(f.height), size: Number(f.size) || 0 }));
    // 4K only when it is not too heavy to download; else full HD; else 720p.
    const pick = sizes.find((f) => f.size > 0 && f.size <= 60 * 1024 * 1024 && f.width >= 1920) ?? sizes.find((f) => f.width >= 1280 && (f.size === 0 || f.size <= 80 * 1024 * 1024)) ?? sizes[sizes.length - 1];
    if (!pick) continue;
    const by = String(h.user ?? "").trim();
    out.push({ id: `pixabay-video:${String(h.id)}`, url: pick.url, width: pick.width, height: pick.height, seconds: Number(h.duration) || 0, credit: `${by ? `Video by ${by.slice(0, 60)}` : "Video"} on Pixabay`, source: "pixabay", ...about(describe(h.tags, h.pageURL)), ...thumbOf(h.videos?.medium?.thumbnail ?? h.videos?.small?.thumbnail ?? h.videos?.large?.thumbnail) });
  }
  // Clips of the frame's shape first: they need no cropping.
  return byShape(out, wide);
}

// Clips already of the frame's shape first (vertical, or wide for a long video).
export const byShape = (videos: StockVideo[], wide = false): StockVideo[] =>
  [...videos].sort((a, b) => (wide ? Number(b.width > b.height) - Number(a.width > a.height) : Number(b.height > b.width) - Number(a.height > a.width)));

// ---------------------------------------------------------------- Coverr video
// Optional source, free on Coverr's Demo tier (50 searches an hour). Its rules
// (coverr.co/license, api.coverr.co/docs):
//   - Demo keys get no premium clips: a premium file without a valid token is
//     a watermarked preview that may not be used, so premium clips are never
//     taken (asked for in the search, and checked again on each result).
//   - Clips used under a Demo key are credited ("Video by … on Coverr"): the
//     publisher adds one line to the caption of a post that uses one.
//   - File addresses carry a token that changes at midnight UTC, so an answer
//     is kept only for the day it was given (COVERR_CACHE_DAY).
//   - When a clip is actually used, Coverr is told (coverrDownloadUrl).
//   - The library is never downloaded in bulk: only clips a video uses.
// AI-generated clips are left out too: footage scenes are meant to be real.
export const COVERR_FILTER = "is_premium:false,-is_ai_generated:true";
export function coverrVideoSearchUrl(query: string, opts: { filter?: boolean } = {}): string {
  const q = new URLSearchParams({ query: query.slice(0, 100), urls: "true", page_size: "20", sort: "popular" });
  if (opts.filter !== false) q.set("filter", COVERR_FILTER);
  return `https://api.coverr.co/videos?${q.toString()}`;
}
// One Coverr clip by its id, with today's file address (for a clip from the library).
export const coverrVideoUrl = (clipId: string): string | null => {
  const m = /^coverr-video:([A-Za-z0-9_-]{4,64})$/.exec(clipId);
  return m ? `https://api.coverr.co/videos/${m[1]}?urls=true` : null;
};

// The day (UTC) a Coverr answer belongs to, sent as a header so the app's
// data cache keeps one answer per day and never serves yesterday's tokens.
export const coverrCacheDay = (now = new Date()): string => now.toISOString().slice(0, 10);
export const COVERR_CACHE_DAY = "x-cache-day";
// Coverr asks to be told when a clip is used (it counts as one request).
export const coverrDownloadUrl = (clipId: string): string | null => {
  const m = /^coverr-video:([A-Za-z0-9_-]{4,64})$/.exec(clipId);
  return m ? `https://api.coverr.co/videos/${m[1]}/stats/downloads` : null;
};

// The name of the person who made a clip, when the answer carries one.
function coverrCreator(v: Record<string, unknown>): string {
  for (const key of ["user", "author", "creator", "contributor"]) {
    const value = v[key];
    const name = typeof value === "string" ? value : value && typeof value === "object" ? (value as { name?: unknown; display_name?: unknown; username?: unknown }).name ?? (value as { display_name?: unknown }).display_name ?? (value as { username?: unknown }).username : "";
    if (typeof name === "string" && name.trim()) return name.replace(/\s+/g, " ").trim().slice(0, 60);
  }
  return "";
}

export function parseCoverrVideos(json: unknown, wide = false): StockVideo[] {
  const data = (json ?? {}) as { hits?: unknown[]; videos?: unknown[]; data?: unknown[] };
  const list = Array.isArray(data.hits) ? data.hits : Array.isArray(data.videos) ? data.videos : Array.isArray(data.data) ? data.data : [];
  const out: StockVideo[] = [];
  for (const raw of list) {
    const v = (raw ?? {}) as Record<string, unknown> & { id?: unknown; duration?: unknown; is_vertical?: unknown; max_width?: unknown; max_height?: unknown; urls?: { mp4?: unknown; mp4_download?: unknown }; title?: unknown; description?: unknown; tags?: unknown };
    // Premium and AI-made clips are never used (see above).
    if (v.is_premium === true || v.premium === true || v.is_ai_generated === true || v.ai === true) continue;
    const url = typeof v.urls?.mp4_download === "string" ? v.urls.mp4_download : typeof v.urls?.mp4 === "string" ? v.urls.mp4 : "";
    if (!url || !isStockVideoUrl(url)) continue;
    const vertical = v.is_vertical === true;
    const by = coverrCreator(v);
    out.push({ id: `coverr-video:${String(v.id)}`, url, width: Number(v.max_width) || (vertical ? 1080 : 1920), height: Number(v.max_height) || (vertical ? 1920 : 1080), seconds: Number(v.duration) || 0, credit: `${by ? `Video by ${by}` : "Video"} on Coverr (coverr.co)`, source: "coverr", ...about(describe(v.title, v.description, v.tags)), ...thumbOf(v.thumbnail ?? v.poster) });
  }
  return byShape(out, wide);
}

// The caption line for a post whose video uses Coverr clips (their Demo tier
// asks for it): the makers when known, else the library. Empty otherwise.
export function coverrCaptionLine(credits: readonly unknown[]): string {
  const coverr = credits.filter((c): c is string => typeof c === "string" && /coverr/i.test(c));
  if (coverr.length === 0) return "";
  const makers = [...new Set(coverr.map((c) => /^Video by (.+?) on Coverr/i.exec(c)?.[1]?.trim()).filter((n): n is string => Boolean(n)))];
  return makers.length > 0 ? `Stock footage: ${makers.slice(0, 4).join(", ")} on Coverr (coverr.co)` : "Stock footage: Coverr (coverr.co)";
}

// A clip long enough for the scene (or the longest there is), never one already used.
export function pickStockVideo(videos: StockVideo[], used: Set<string>, seconds: number): StockVideo | null {
  const fresh = videos.filter((v) => !used.has(v.id));
  return fresh.find((v) => v.seconds >= seconds) ?? fresh.sort((a, b) => b.seconds - a.seconds)[0] ?? null;
}

// ------------------------------------------------------------------ Pixabay
// Pixabay's free key allows 100 searches a minute; its answers must be kept
// for 24 hours, and its pictures downloaded (never linked to), which is what
// the worker does. "largeImageURL" is the picture at up to 1280 pixels.
export function pixabaySearchUrl(query: string, key: string, wide = false): string {
  const q = new URLSearchParams({ key, q: query, image_type: "photo", orientation: wide ? "horizontal" : "vertical", safesearch: "true", per_page: "20", min_width: wide ? "1280" : "720", min_height: wide ? "720" : "1000" });
  return `https://pixabay.com/api/?${q.toString()}`;
}

export function parsePixabay(json: unknown, wide = false): StockPhoto[] {
  const hits = (json as { hits?: unknown[] } | null)?.hits;
  if (!Array.isArray(hits)) return [];
  const out: StockPhoto[] = [];
  for (const raw of hits) {
    const h = (raw ?? {}) as Record<string, unknown>;
    const url = typeof h.largeImageURL === "string" ? h.largeImageURL : "";
    if (!/^https:\/\/pixabay\.com\/get\//.test(url) && !/^https:\/\/cdn\.pixabay\.com\//.test(url)) continue;
    const width = Number(h.imageWidth);
    const height = Number(h.imageHeight);
    if (wide ? !(width > height) : !(height >= width)) continue;
    const by = String(h.user ?? "").trim();
    out.push({ id: `pixabay:${String(h.id)}`, url, source: "pixabay", credit: `${by ? `Photo by ${by.slice(0, 60)}` : "Photo"} on Pixabay`, ...about(describe(h.tags, h.pageURL)) });
  }
  return out;
}

// ------------------------------------------------------------------ Wikimedia Commons
// Files on Wikimedia Commons whose licence is CC0 or the public domain, at
// 2560 pixels wide: most of them are wide, and the centre of a wide picture
// fills the tall frame, so a large copy keeps it sharp. Tall photographs
// first; wide ones only when large. Only
// the two collections of modern stock photographs are searched (copied to
// Commons from Unsplash and Pixabay while those sites published under CC0):
// the rest of Commons answers a search like "money" with old paintings and
// kitchen tools.
export const WIKIMEDIA_COLLECTIONS = ["Images_from_Unsplash", "Images_from_Pixabay"];
export function wikimediaSearchUrl(query: string): string {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${query} filetype:bitmap incategory:${WIKIMEDIA_COLLECTIONS.join("|")}`,
    gsrlimit: "40",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiextmetadatafilter: "LicenseShortName|License|Artist",
    iiurlwidth: "2560",
  });
  return `https://commons.wikimedia.org/w/api.php?${q.toString()}`;
}

const plain = (html: unknown): string =>
  String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

// Commons reports some refusals inside an ordinary answer ("error"), for
// example when it asks clients to slow down.
export const wikimediaRefused = (json: unknown): boolean => Boolean((json as { error?: unknown } | null)?.error);

export function parseWikimedia(json: unknown): StockPhoto[] {
  const pages = (json as { query?: { pages?: unknown[] } } | null)?.query?.pages;
  if (!Array.isArray(pages)) return [];
  const tall: StockPhoto[] = [];
  const wide: StockPhoto[] = [];
  for (const raw of pages) {
    const page = (raw ?? {}) as { pageid?: unknown; title?: unknown; imageinfo?: Record<string, unknown>[] };
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const meta = (info.extmetadata ?? {}) as Record<string, { value?: unknown } | undefined>;
    const licence = `${String(meta.License?.value ?? "")} ${String(meta.LicenseShortName?.value ?? "")}`.toLowerCase();
    if (!/\b(cc0|pd|public domain)\b/.test(licence)) continue;
    const mime = String(info.mime ?? "");
    if (mime !== "image/jpeg" && mime !== "image/png") continue;
    const url = typeof info.thumburl === "string" ? info.thumburl : "";
    if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(url)) continue;
    const width = Number(info.width);
    const height = Number(info.height);
    const by = plain(meta.Artist?.value).slice(0, 60);
    const photo: StockPhoto = { id: `wikimedia:${String(page.pageid)}`, url, source: "wikimedia", credit: `${by ? `Photo by ${by}` : "Photo"}, public domain (via Wikimedia Commons)`, ...about(describe(page.title)) };
    if (width >= 800 && height >= 1000 && height >= width * 1.15) tall.push(photo);
    else if (width >= 1600 && height >= 900) wide.push(photo);
  }
  return [...tall, ...wide];
}

// ------------------------------------------------------------------ search
export type StockOptions = { pexelsKey?: string; pixabayKey?: string; openverse?: boolean; wikimedia?: boolean; fetchImpl?: typeof fetch; init?: (source: StockSource) => RequestInit; wide?: boolean };
export const stockAvailable = (opts: StockOptions): boolean => Boolean(opts.pexelsKey) || Boolean(opts.pixabayKey) || opts.openverse !== false || opts.wikimedia !== false;

// What a source answered: how many photographs, or why none (a refusal is
// "busy" when the source asked to slow down).
export type StockReport = { source: StockSource; status: number; found: number; busy: boolean };
export type StockSearch = { photos: StockPhoto[]; reports: StockReport[] };

// Photographs for a search, from every source that is set up, best first.
// A source that fails or has nothing adds nothing, and says why.
export async function searchStockDetailed(query: string, opts: StockOptions = {}): Promise<StockSearch> {
  const get = opts.fetchImpl ?? fetch;
  const photos: StockPhoto[] = [];
  const reports: StockReport[] = [];
  const ask = async (source: StockSource, url: string, headers: Record<string, string>, parse: (json: unknown) => StockPhoto[]) => {
    try {
      const res = await get(url, { headers: { "User-Agent": AGENT, ...headers }, signal: AbortSignal.timeout(15_000), ...(opts.init?.(source) ?? {}) });
      const json: unknown = res.ok ? await res.json() : null;
      const refused = source === "wikimedia" && wikimediaRefused(json);
      const list = res.ok && !refused ? parse(json) : [];
      photos.push(...list);
      reports.push({ source, status: refused ? 503 : res.status, found: list.length, busy: refused || res.status === 429 || res.status === 503 });
    } catch {
      reports.push({ source, status: 0, found: 0, busy: false });
    }
  };
  const wide = opts.wide === true;
  if (opts.pexelsKey) await ask("pexels", pexelsSearchUrl(query, wide), { Authorization: opts.pexelsKey }, (json) => parsePexels(json, wide));
  if (opts.pixabayKey) await ask("pixabay", pixabaySearchUrl(query, opts.pixabayKey, wide), {}, (json) => parsePixabay(json, wide));
  if (opts.openverse !== false) await ask("openverse", openverseSearchUrl(query), {}, parseOpenverse);
  if (opts.wikimedia !== false) await ask("wikimedia", wikimediaSearchUrl(query), {}, parseWikimedia);
  return { photos, reports };
}

export async function searchStock(query: string, opts: StockOptions = {}): Promise<StockPhoto[]> {
  return (await searchStockDetailed(query, opts)).photos;
}

// One line for the log: what each source answered.
export const stockReportLine = (reports: StockReport[]): string =>
  reports.map((r) => `${r.source} ${r.status === 0 ? "unreachable" : r.status === 200 ? `${r.found} found` : r.busy ? `busy (${r.status})` : `refused (${r.status})`}`).join(", ");

// Whether every source that answered nothing did so because it was busy:
// then trying again within the hour is worth it.
export const stockWasBusy = (reports: StockReport[]): boolean => reports.some((r) => r.busy);

// Whether a photograph may be taken from this address. Only the sources'
// own picture servers are accepted.
export const isStockUrl = (url: string): boolean =>
  /^https:\/\/(images\.pexels\.com|pixabay\.com\/get|cdn\.pixabay\.com|api\.openverse\.org\/v1\/images|(upload|thumb)\.wikimedia\.org)\//.test(url);

// The first photograph not yet used in this video, starting a little way in
// for later scenes so that neighbouring scenes on the same subject differ.
export function pickStock(photos: StockPhoto[], used: Set<string>, index = 0): StockPhoto | null {
  const fresh = photos.filter((photo) => !used.has(photo.id));
  if (fresh.length === 0) return null;
  return fresh[index % Math.min(fresh.length, 5)];
}

const MAX_BYTES = 15 * 1024 * 1024;

// The photograph itself. Anything that is not a picture, or is too large to
// be one, is refused.
export async function downloadStock(photo: StockPhoto, fetchImpl: typeof fetch = fetch): Promise<{ bytes: Uint8Array; extension: "jpg" | "png" | "webp" }> {
  const res = await fetchImpl(photo.url, { headers: { "User-Agent": AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`stock photo: HTTP ${res.status}`);
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  const extension = type.includes("png") ? "png" : type.includes("webp") ? "webp" : type.includes("jpeg") || type.includes("jpg") ? "jpg" : null;
  if (!extension) throw new Error(`stock photo: not a picture (${type || "unknown type"})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength < 5_000 || bytes.byteLength > MAX_BYTES) throw new Error("stock photo: unexpected size");
  return { bytes, extension };
}
