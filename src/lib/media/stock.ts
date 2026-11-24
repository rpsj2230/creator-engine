// Free stock photographs for scenes, used when an AI picture cannot be had
// (the free daily allowance is used up, or AI pictures are not set up). A
// scene is searched for by what it shows, and a tall photograph is fitted to
// the frame like any other picture.
//
// Two sources, in this order when both are available:
//   Pexels      free with a key the owner adds (PEXELS_API_KEY)
//   Openverse   needs no key or account: public-domain photographs only
//               (CC0 and public-domain mark), which may be used without credit
//
// No server-only imports: this runs in the render worker.

export type StockSource = "pexels" | "openverse";
export type StockPhoto = { id: string; url: string; source: StockSource; credit: string };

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
    out.push({ id: `openverse:${String(r.id)}`, url: `${thumb}?full_size=true`, source: "openverse", credit: `${creator ? `Photo by ${creator.slice(0, 60)}` : "Photo"}, public domain (via Openverse)` });
  }
  return out;
}

// ------------------------------------------------------------------ Pexels
export function pexelsSearchUrl(query: string): string {
  const q = new URLSearchParams({ query, orientation: "portrait", per_page: "20" });
  return `https://api.pexels.com/v1/search?${q.toString()}`;
}

export function parsePexels(json: unknown): StockPhoto[] {
  const photos = (json as { photos?: unknown[] } | null)?.photos;
  if (!Array.isArray(photos)) return [];
  const out: StockPhoto[] = [];
  for (const raw of photos) {
    const p = (raw ?? {}) as { id?: unknown; photographer?: unknown; src?: Record<string, unknown> };
    // "portrait" is the photograph cut to 800 by 1200.
    const url = typeof p.src?.portrait === "string" ? p.src.portrait : typeof p.src?.large2x === "string" ? p.src.large2x : "";
    if (!/^https:\/\/images\.pexels\.com\//.test(url)) continue;
    const by = String(p.photographer ?? "").trim();
    out.push({ id: `pexels:${String(p.id)}`, url, source: "pexels", credit: `${by ? `Photo by ${by.slice(0, 60)}` : "Photo"} on Pexels` });
  }
  return out;
}

// ------------------------------------------------------------------ search
export type StockOptions = { pexelsKey?: string; openverse?: boolean; fetchImpl?: typeof fetch };
export const stockAvailable = (opts: StockOptions): boolean => Boolean(opts.pexelsKey) || opts.openverse !== false;

// Photographs for a search, from every source that is set up, best first.
// A source that fails or has nothing simply adds nothing.
export async function searchStock(query: string, opts: StockOptions = {}): Promise<StockPhoto[]> {
  const get = opts.fetchImpl ?? fetch;
  const found: StockPhoto[] = [];
  if (opts.pexelsKey) {
    try {
      const res = await get(pexelsSearchUrl(query), { headers: { Authorization: opts.pexelsKey, "User-Agent": AGENT }, signal: AbortSignal.timeout(15_000) });
      if (res.ok) found.push(...parsePexels(await res.json()));
    } catch {
      // The next source is tried.
    }
  }
  if (opts.openverse !== false) {
    try {
      const res = await get(openverseSearchUrl(query), { headers: { "User-Agent": AGENT }, signal: AbortSignal.timeout(15_000) });
      if (res.ok) found.push(...parseOpenverse(await res.json()));
    } catch {
      // Nothing from this source this time.
    }
  }
  return found;
}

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
