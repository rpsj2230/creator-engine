import { describe, expect, it } from "vitest";
import { downloadStock, isStockUrl, openverseSearchUrl, parseOpenverse, parsePexels, parsePixabay, parseWikimedia, pexelsSearchUrl, pickStock, pixabaySearchUrl, searchStock, searchStockDetailed, stockAvailable, stockQueries, stockReportLine, stockWasBusy, wikimediaSearchUrl, type StockPhoto } from "@/lib/media/stock";
import { isScenePicture, picturesCheck, stockCredits } from "@/lib/media/pictures";

const ID = "499767b9-30ff-435f-a743-ce9aee033cfe";
const openverseResult = (over: Record<string, unknown> = {}) => ({ id: ID, title: "Business Man", creator: "Direct Media", license: "cc0", width: 4480, height: 6720, url: "https://cdn.example.com/a.jpg", thumbnail: `https://api.openverse.org/v1/images/${ID}/thumb/`, mature: false, ...over });

const pixabayHit = (over: Record<string, unknown> = {}) => ({ id: 123, user: "Pixa User", imageWidth: 3000, imageHeight: 4500, largeImageURL: "https://pixabay.com/get/abc_1280.jpg", pageURL: "https://pixabay.com/photos/x-123/", ...over });
const commonsPage = (over: Record<string, unknown> = {}, meta: Record<string, string> = {}) => ({
  pageid: 77,
  title: "File:Man at a laptop in an office (Unsplash).jpg",
  imageinfo: [{ width: 5472, height: 3648, mime: "image/jpeg", thumburl: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Man.jpg/2560px-Man.jpg", extmetadata: { License: { value: meta.license ?? "cc0" }, LicenseShortName: { value: meta.short ?? "CC0" }, Artist: { value: '<a href="//x">Jane Doe</a>' } }, ...over }],
});

describe("Pixabay and Wikimedia Commons", () => {
  it("asks Pixabay for tall, safe photographs with the owner's key", () => {
    const url = new URL(pixabaySearchUrl("laptop office", "KEY"));
    expect(url.origin + url.pathname).toBe("https://pixabay.com/api/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ key: "KEY", q: "laptop office", image_type: "photo", orientation: "vertical", safesearch: "true" });
  });

  it("reads Pixabay photographs, tall ones only, from Pixabay's own address", () => {
    expect(parsePixabay({ hits: [pixabayHit()] })).toEqual([{ id: "pixabay:123", url: "https://pixabay.com/get/abc_1280.jpg", source: "pixabay", credit: "Photo by Pixa User on Pixabay", about: "https://pixabay.com/photos/x-123/" }]);
    expect(parsePixabay({ hits: [pixabayHit({ imageWidth: 4500, imageHeight: 3000 })] })).toEqual([]);
    expect(parsePixabay({ hits: [pixabayHit({ largeImageURL: "https://evil.example/x.jpg" })] })).toEqual([]);
    expect(parsePixabay(null)).toEqual([]);
  });

  it("searches only Commons' collections of modern stock photographs", () => {
    const url = new URL(wikimediaSearchUrl("desk"));
    expect(url.origin + url.pathname).toBe("https://commons.wikimedia.org/w/api.php");
    expect(url.searchParams.get("gsrsearch")).toBe("desk filetype:bitmap incategory:Images_from_Unsplash|Images_from_Pixabay");
    expect(url.searchParams.get("iiurlwidth")).toBe("2560");
  });

  it("keeps only public-domain and CC0 files from Commons, large enough for the frame", () => {
    expect(parseWikimedia({ query: { pages: [commonsPage()] } })).toEqual([
      { id: "wikimedia:77", url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Man.jpg/2560px-Man.jpg", source: "wikimedia", credit: "Photo by Jane Doe, public domain (via Wikimedia Commons)", about: "File:Man at a laptop in an office (Unsplash).jpg" },
    ]);
    // A licence that needs credit or sharing alike, a small or odd file, an unexpected address: none.
    expect(parseWikimedia({ query: { pages: [commonsPage({}, { license: "cc-by-sa-4.0", short: "CC BY-SA 4.0" })] } })).toEqual([]);
    expect(parseWikimedia({ query: { pages: [commonsPage({ width: 900, height: 600 })] } })).toEqual([]);
    expect(parseWikimedia({ query: { pages: [commonsPage({ mime: "image/svg+xml" })] } })).toEqual([]);
    expect(parseWikimedia({ query: { pages: [commonsPage({ thumburl: "https://evil.example/x.jpg" })] } })).toEqual([]);
    // Tall photographs come before wide ones.
    const tall = commonsPage({ width: 3000, height: 4500 });
    tall.pageid = 78;
    expect(parseWikimedia({ query: { pages: [commonsPage(), tall] } }).map((p) => p.id)).toEqual(["wikimedia:78", "wikimedia:77"]);
  });

  it("downloads only from the libraries' own picture addresses", () => {
    for (const url of ["https://images.pexels.com/photos/1/a.jpeg", "https://pixabay.com/get/abc.jpg", "https://api.openverse.org/v1/images/x/thumb/?full_size=true", "https://upload.wikimedia.org/a.jpg", "https://thumb.wikimedia.org/a.jpg"]) expect(isStockUrl(url), url).toBe(true);
    for (const url of ["https://evil.example/a.jpg", "http://images.pexels.com/a.jpg", "https://wikimedia.org.evil.example/a.jpg"]) expect(isStockUrl(url), url).toBe(false);
  });
});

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
    expect(photos).toEqual([{ id: `openverse:${ID}`, url: `https://api.openverse.org/v1/images/${ID}/thumb/?full_size=true`, source: "openverse", credit: "Photo by Direct Media, public domain (via Openverse)", about: "Business Man" }]);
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

  it("uses the keyless sources by default, the keyed ones when a key is set, and none when switched off", () => {
    expect(stockAvailable({})).toBe(true);
    expect(stockAvailable({ openverse: false })).toBe(true);
    expect(stockAvailable({ openverse: false, wikimedia: false })).toBe(false);
    expect(stockAvailable({ openverse: false, wikimedia: false, pexelsKey: "k" })).toBe(true);
    expect(stockAvailable({ openverse: false, wikimedia: false, pixabayKey: "k" })).toBe(true);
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
    const found = await searchStock("person laptop", { pexelsKey: "my-key", wikimedia: false, fetchImpl });
    expect(asked.length).toBe(2);
    expect(found.map((p) => p.source)).toEqual(["openverse"]);
    expect(await searchStock("x", { openverse: false, wikimedia: false, fetchImpl })).toEqual([]);
  });

  it("says what each source answered, and when a source only asked to slow down", async () => {
    const fetchImpl = (async (url: string | URL) => {
      const address = String(url);
      if (address.includes("pixabay")) return new Response(JSON.stringify({ hits: [pixabayHit()] }), { status: 200 });
      if (address.includes("openverse")) return new Response("Too many requests", { status: 429 });
      // Commons reports a refusal inside an ordinary answer.
      return new Response(JSON.stringify({ error: { code: "ratelimited" } }), { status: 200 });
    }) as typeof fetch;
    const search = await searchStockDetailed("laptop", { pixabayKey: "k", fetchImpl });
    expect(search.photos.map((p) => p.source)).toEqual(["pixabay"]);
    expect(stockReportLine(search.reports)).toBe("pixabay 1 found, openverse busy (429), wikimedia busy (503)");
    expect(stockWasBusy(search.reports)).toBe(true);
    const quiet = await searchStockDetailed("laptop", { openverse: false, wikimedia: false, pixabayKey: "k", fetchImpl });
    expect(stockWasBusy(quiet.reports)).toBe(false);
  });

  it("keeps the libraries' answers for a day when asked (Pixabay requires it)", async () => {
    const inits: RequestInit[] = [];
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      inits.push(init ?? {});
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as typeof fetch;
    await searchStockDetailed("laptop", { wikimedia: false, fetchImpl, init: () => ({ next: { revalidate: 86_400 } }) as RequestInit });
    expect((inits[0] as { next?: { revalidate?: number } }).next?.revalidate).toBe(86_400);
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
