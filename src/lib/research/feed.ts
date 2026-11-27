import { XMLParser } from "fast-xml-parser";

export type FeedItem = { title: string; url: string; summary: string | null; publishedAt: string | null };

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", trimValues: true });

const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "object" && "#text" in (value as Record<string, unknown>)) return String((value as Record<string, unknown>)["#text"]);
  return "";
}

function clean(value: unknown, max: number): string {
  return text(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function toIso(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function atomLink(link: unknown): string {
  type Link = string | Record<string, string>;
  const links = asArray<Link>(link as Link | Link[] | undefined);
  const preferred = links.find((l) => typeof l === "object" && (l["@_rel"] === "alternate" || !l["@_rel"])) ?? links[0];
  return typeof preferred === "string" ? preferred : (preferred?.["@_href"] ?? "");
}

// Reads RSS 2.0, RSS 1.0 and Atom feeds into one shape. Items without a
// title or an https link are dropped so every stored item is traceable.
export function parseFeed(xml: string): FeedItem[] {
  const doc = parser.parse(xml);
  const rssItems = asArray(doc?.rss?.channel?.item ?? doc?.["rdf:RDF"]?.item);
  const atomEntries = asArray(doc?.feed?.entry);
  const items: FeedItem[] = [
    ...rssItems.map((item: Record<string, unknown>) => ({
      title: clean(item.title, 300),
      url: text(item.link) || text(item.guid),
      summary: clean(item.description ?? item["content:encoded"], 600) || null,
      publishedAt: toIso(item.pubDate ?? item["dc:date"]),
    })),
    ...atomEntries.map((entry: Record<string, unknown>) => ({
      title: clean(entry.title, 300),
      url: atomLink(entry.link),
      summary: clean(entry.summary ?? entry.content ?? (entry["media:group"] as Record<string, unknown> | undefined)?.["media:description"], 600) || null,
      publishedAt: toIso(entry.published ?? entry.updated),
    })),
  ];
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item.title || !/^https:\/\//.test(item.url) || seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

// Feeds are fetched from the server, so addresses that could point inside a
// private network are refused.
export function assertPublicFeedUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a full feed address starting with https://");
  }
  const host = url.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
  if (url.protocol !== "https:" || isIp || host === "localhost" || !host.includes(".") || /\.(local|internal|lan)$/.test(host)) {
    throw new Error("Only public https feed addresses are allowed.");
  }
  return url;
}

export async function fetchFeed(value: string): Promise<FeedItem[]> {
  const url = assertPublicFeedUrl(value);
  const response = await fetch(url, {
    headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5", "User-Agent": "CreatorEngine/1.0 (feed reader)" },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`The feed returned HTTP ${response.status}.`);
  const body = await response.text();
  if (body.length > 3_000_000) throw new Error("The feed is too large to read.");
  const items = parseFeed(body);
  if (items.length === 0) throw new Error("No items found. Check that the address is an RSS or Atom feed.");
  return items;
}

export function googleNewsFeedUrl(query: string, country: "IN" | "SG") {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-${country}&gl=${country}&ceid=${country}:en`;
}
