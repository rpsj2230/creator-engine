import { describe, expect, it } from "vitest";
import { assertPublicFeedUrl, googleNewsFeedUrl, parseFeed } from "@/lib/research/feed";

const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>First &amp; best</title><link>https://example.com/a</link><description><![CDATA[<p>Hello <b>world</b></p>]]></description><pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate></item>
<item><title>Insecure</title><link>http://example.com/b</link></item>
<item><title></title><link>https://example.com/c</link></item>
<item><title>Duplicate</title><link>https://example.com/a</link></item>
</channel></rss>`;

const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title>Video one</title><link rel="alternate" href="https://example.com/v1"/><published>2026-11-01T00:00:00+00:00</published><summary>About agents</summary></entry>
<entry><title type="html">Video two</title><link href="https://example.com/v2"/><updated>2026-11-03T00:00:00Z</updated></entry>
</feed>`;

describe("parseFeed", () => {
  it("reads RSS, strips markup and drops untraceable items", () => {
    const items = parseFeed(rss);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      title: "First & best",
      url: "https://example.com/a",
      summary: "Hello world",
      publishedAt: "2026-11-02T10:00:00.000Z",
    });
  });

  it("reads Atom entries with either link form", () => {
    const items = parseFeed(atom);
    expect(items.map((i) => i.url)).toEqual(["https://example.com/v1", "https://example.com/v2"]);
    expect(items[0].summary).toBe("About agents");
    expect(items[1].publishedAt).toBe("2026-11-03T00:00:00.000Z");
  });

  it("returns nothing for content that is not a feed", () => {
    expect(parseFeed("<html><body>nope</body></html>")).toEqual([]);
  });
});

describe("assertPublicFeedUrl", () => {
  it("accepts public https addresses", () => {
    expect(assertPublicFeedUrl("https://news.example.com/rss").hostname).toBe("news.example.com");
  });
  it.each(["http://example.com/rss", "https://localhost/rss", "https://127.0.0.1/rss", "https://10.0.0.5/x", "https://[::1]/x", "https://intranet/x", "https://box.internal/x", "not a url"])(
    "refuses %s",
    (value) => {
      expect(() => assertPublicFeedUrl(value)).toThrow();
    },
  );
});

describe("googleNewsFeedUrl", () => {
  it("builds a search feed for the chosen country", () => {
    expect(googleNewsFeedUrl("AI agents", "IN")).toBe("https://news.google.com/rss/search?q=AI%20agents&hl=en-IN&gl=IN&ceid=IN:en");
  });
});
