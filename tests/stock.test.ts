import { describe, expect, it } from "vitest";
import { downloadStock, openverseSearchUrl, parseOpenverse, parsePexels, pexelsSearchUrl, pickStock, searchStock, stockAvailable, stockQueries, type StockPhoto } from "@/lib/media/stock";
import { isScenePicture, picturesCheck, stockCredits } from "@/lib/media/pictures";

const ID = "499767b9-30ff-435f-a743-ce9aee033cfe";
const openverseResult = (over: Record<string, unknown> = {}) => ({ id: ID, title: "Business Man", creator: "Direct Media", license: "cc0", width: 4480, height: 6720, url: "https://cdn.example.com/a.jpg", thumbnail: `https://api.openverse.org/v1/images/${ID}/thumb/`, mature: false, ...over });

describe("searching for a scene's photograph", () => {
  it("searches by the scene's topic, with a general search to fall back on", () => {
    expect(stockQueries("Save money on rent in your first year", 0)[0]).toBe("money");
    expect(stockQueries("Call your family back home", 0)[0]).toBe("family");
    expect(stockQueries("Use an AI agent for reports", 0)[0]).toBe("laptop office");
    expect(stockQueries("Plan your week on the calendar", 0)[0]).toBe("notebook");
    // A scene that names nothing gets general searches, different for neighbours.
    expect(stockQueries("Follow for more", 0)[0]).not.toBe(stockQueries("Follow for more", 1)[0]);
    for (const caption of ["Clear your inbox", "Singapore MRT", "Book your flight", "Cook at home", "Learn a skill", "Check your phone", "Something else entirely", ""]) {
      const queries = stockQueries(caption, 2);
      expect(queries.length, caption).toBeGreaterThanOrEqual(2);
      expect(new Set(queries).size, caption).toBe(queries.length);
      for (const query of queries) expect(query.split(" ").length, query).toBeLessThanOrEqual(2);
    }
    // Two scenes on the same topic start from different searches.
    expect(stockQueries("Use AI", 0)[0]).not.toBe(stockQueries("Use AI", 1)[0]);
  });

  it("asks only for public-domain, tall photographs", () => {
    const url = new URL(openverseSearchUrl("person laptop"));
    expect(url.origin + url.pathname).toBe("https://api.openverse.org/v1/images/");
    expect(url.searchParams.get("license")).toBe("cc0,pdm");
    expect(url.searchParams.get("aspect_ratio")).toBe("tall");
    expect(url.searchParams.get("source")).toBe("stocksnap");
    expect(url.searchParams.get("mature")).toBe("false");
    expect(new URL(pexelsSearchUrl("person laptop")).searchParams.get("orientation")).toBe("portrait");
  });
});

describe("reading what the photo sources return", () => {
  it("keeps public-domain photographs that fit a vertical frame, fetched at full size", () => {
    const photos = parseOpenverse({ results: [openverseResult()] });
    expect(photos).toEqual([{ id: `openverse:${ID}`, url: `https://api.openverse.org/v1/images/${ID}/thumb/?full_size=true`, source: "openverse", credit: "Photo by Direct Media, public domain (via Openverse)" }]);
  });

  it("drops anything that needs credit, is unsuitable, too small, wide, or from an unexpected address", () => {
    const bad = [
      openverseResult({ license: "by" }),
      openverseResult({ license: "by-sa" }),
      openverseResult({ mature: true }),
      openverseResult({ width: 400, height: 600 }),
      openverseResult({ width: 6000, height: 4000 }),
      openverseResult({ thumbnail: "https://evil.example.com/thumb/" }),
      openverseResult({ thumbnail: `https://api.openverse.org/v1/images/${ID}/thumb/?redirect=https://evil.example.com` }),
    ];
    expect(parseOpenverse({ results: bad })).toEqual([]);
    expect(parseOpenverse(null)).toEqual([]);
    expect(parseOpenverse({ results: "nope" })).toEqual([]);
  });

  it("reads Pexels photographs with their photographers", () => {
    const photos = parsePexels({ photos: [{ id: 12, photographer: "Asha Rao", src: { portrait: "https://images.pexels.com/photos/12/a.jpeg?h=1200&w=800", large2x: "https://images.pexels.com/photos/12/b.jpeg" } }, { id: 13, photographer: "X", src: { portrait: "https://elsewhere.example.com/a.jpg" } }] });
    expect(photos).toEqual([{ id: "pexels:12", url: "https://images.pexels.com/photos/12/a.jpeg?h=1200&w=800", source: "pexels", credit: "Photo by Asha Rao on Pexels" }]);
    expect(parsePexels({})).toEqual([]);
  });
});

describe("choosing and fetching", () => {
  const photo = (n: number): StockPhoto => ({ id: `openverse:${n}`, url: `https://api.openverse.org/v1/images/${n}/thumb/?full_size=true`, source: "openverse", credit: "Photo, public domain (via Openverse)" });

  it("never uses a photograph twice in one video, and varies neighbouring scenes", () => {
    const photos = [1, 2, 3, 4, 5, 6].map(photo);
    const used = new Set<string>();
    const first = pickStock(photos, used, 0)!;
    used.add(first.id);
    const second = pickStock(photos, used, 1)!;
    expect(second.id).not.toBe(first.id);
    expect(pickStock(photos, new Set(photos.map((p) => p.id)), 0)).toBeNull();
    expect(pickStock([], new Set(), 0)).toBeNull();
  });

  it("uses the keyless source by default, the keyed one when a key is set, and neither when switched off", () => {
    expect(stockAvailable({})).toBe(true);
    expect(stockAvailable({ openverse: false })).toBe(false);
    expect(stockAvailable({ openverse: false, pexelsKey: "k" })).toBe(true);
  });

  it("asks each source that is set up, and survives one failing", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      asked.push(String(url));
      if (String(url).includes("pexels")) {
        expect((init?.headers as Record<string, string>).Authorization).toBe("my-key");
        throw new Error("network down");
      }
      return new Response(JSON.stringify({ results: [openverseResult()] }), { status: 200 });
    }) as typeof fetch;
    const found = await searchStock("person laptop", { pexelsKey: "my-key", fetchImpl });
    expect(asked.length).toBe(2);
    expect(found.map((p) => p.source)).toEqual(["openverse"]);
    expect(await searchStock("x", { openverse: false, fetchImpl })).toEqual([]);
  });

  it("refuses a download that is not a picture", async () => {
    const page = (async () => new Response("<html>Attention Required</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    await expect(downloadStock(photo(1), page)).rejects.toThrow("not a picture");
    const missing = (async () => new Response("", { status: 404 })) as typeof fetch;
    await expect(downloadStock(photo(1), missing)).rejects.toThrow("HTTP 404");
    const picture = (async () => new Response(new Uint8Array(20_000), { status: 200, headers: { "content-type": "image/jpeg" } })) as typeof fetch;
    expect((await downloadStock(photo(1), picture)).extension).toBe("jpg");
  });
});

describe("stock photographs in a finished video", () => {
  it("count as pictures, and their makers are listed once each", () => {
    expect(isScenePicture("stock")).toBe(true);
    expect(stockCredits([{ credit: "Photo by A on Pexels" }, { credit: "Photo by A on Pexels" }, { credit: " Photo by B,  public domain " }, {}, { credit: 5 }])).toEqual(["Photo by A on Pexels", "Photo by B, public domain"]);
    const check = picturesCheck({ waiting: [], recent: [{ id: "a", title: "With stock", pictures: ["stock", "stock", "ai", "own"] }] });
    expect(check.state).toBe("ok");
    expect(check.detail).toContain("1 AI picture, 2 free stock photos, 1 of your own");
  });
});
