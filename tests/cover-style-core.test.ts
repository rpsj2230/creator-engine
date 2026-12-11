import { describe, expect, it } from "vitest";
import {
  allCoverStyles,
  BUILT_IN_STYLES,
  COVER_BACKDROPS,
  COVER_KEYS,
  COVER_SIDES,
  COVER_TONES,
  COVER_WORDS,
  COVER_YOU,
  coverReady,
  coverRecord,
  coverSources,
  coverStyle,
  fixStyle,
  newStyleKey,
  pickCover,
  sourceFits,
  styleSummary,
  withCampaignStyle,
  type CoverStyleSpec,
} from "@/lib/media/cover-style-core";
import { DEFAULT_PRESENTER, parsePresenter, withCoverRecord, type FacePlace, type PresenterLook, type PresenterPhoto, type PresenterSettings } from "@/lib/media/presenter-core";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STILL_FACE: FacePlace = { x: 0.5, y: 0.25, size: 0.15, width: 1080, height: 1920 };
const CUT_FACE: FacePlace = { x: 0.5, y: 0.45, size: 0.3, width: 1080, height: 913 };

const look = (n: number, over: Partial<PresenterLook> = {}): PresenterLook => ({
  id: id(n),
  label: `Look ${n}`,
  blur: false,
  status: "ready",
  hdAssetId: id(100 + n),
  dataAssetId: id(200 + n),
  wideHdAssetId: id(300 + n),
  wideDataAssetId: id(400 + n),
  cutoutAssetId: id(500 + n),
  cutoutFace: CUT_FACE,
  stillAssetId: id(600 + n),
  stillFace: STILL_FACE,
  error: null,
  claimedAt: null,
  tries: 1,
  preparedAt: "2026-12-11T00:00:00.000Z",
  lastUsedAt: null,
  paused: false,
  ...over,
});

const photo = (n: number, over: Partial<PresenterPhoto> = {}): PresenterPhoto => ({
  id: id(n),
  label: `Photo ${n}`,
  status: "ready",
  stillAssetId: id(700 + n),
  stillFace: STILL_FACE,
  cutoutAssetId: id(800 + n),
  cutoutFace: CUT_FACE,
  error: null,
  claimedAt: null,
  tries: 1,
  preparedAt: "2026-12-11T00:00:00.000Z",
  lastUsedAt: null,
  paused: false,
  ...over,
});

const settings = (over: Partial<PresenterSettings> = {}): PresenterSettings => ({
  ...DEFAULT_PRESENTER,
  enabled: true,
  consent: true,
  voiceAssetId: id(900),
  looks: [look(1), look(2)],
  ...over,
});

const post = (n: number, campaignId: string | null = null) => ({ contentId: id(5000 + n), campaignId });

// Makes covers for posts one after another, as the claim route does, and
// returns the styles chosen.
function run(p: PresenterSettings, posts: { contentId: string; campaignId: string | null; lookId?: string | null }[]): { p: PresenterSettings; styles: string[]; sources: string[] } {
  const styles: string[] = [];
  const sources: string[] = [];
  for (const item of posts) {
    const pick = pickCover(p, item);
    if (!pick) throw new Error("no cover");
    styles.push(pick.style.key);
    sources.push(pick.source.id);
    p = withCoverRecord(p, coverRecord(pick, item));
  }
  return { p, styles, sources };
}

describe("cover styles", () => {
  it("has the ten styles the owner chose, each with a unique key and a name", () => {
    expect(BUILT_IN_STYLES.map((s) => s.key)).toEqual(["fade", "behind", "left", "pop", "split", "closeup", "mono", "circle", "card", "duotone"]);
    expect(new Set(BUILT_IN_STYLES.map((s) => s.name)).size).toBe(10);
    for (const s of BUILT_IN_STYLES) expect(fixStyle(s.spec)).toEqual(s.spec);
  });

  it("settles parts that do not go together, the same way every time", () => {
    // Centred kinds are always centred.
    for (const you of ["circle", "card", "split", "closeup"] as const) expect(fixStyle({ you, side: "left" }).side).toBe("center");
    // Words beside a centred owner go above (cut-out, circle) or below (others).
    expect(fixStyle({ you: "cutout", side: "center", words: "side" }).words).toBe("top");
    expect(fixStyle({ you: "photo", side: "center", words: "side" }).words).toBe("bottom");
    // A cut-out stands on the bottom edge: never words below it.
    expect(fixStyle({ you: "cutout", side: "center", words: "bottom" }).words).toBe("top");
    expect(fixStyle({ you: "cutout", side: "left", words: "bottom" }).words).toBe("side");
    expect(fixStyle({ you: "split", words: "top" }).words).toBe("bottom");
    // A picture that fills the cover has nothing behind it.
    expect(fixStyle({ you: "photo", backdrop: "grid" }).backdrop).toBe("brand");
    // Words behind only for a centred cut-out with words above.
    expect(fixStyle({ you: "cutout", side: "left", words: "side", behind: true }).behind).toBe(false);
    expect(fixStyle({ you: "photo", behind: true }).behind).toBe(false);
    expect(fixStyle({ you: "cutout", side: "center", words: "top", behind: true }).behind).toBe(true);
  });

  it("turns anything into a style that can be drawn", () => {
    for (const raw of [null, undefined, 3, "x", [], { you: "nope", side: 4, tone: "sepia" }]) {
      const s = fixStyle(raw);
      expect(COVER_YOU).toContain(s.you);
      expect(COVER_SIDES).toContain(s.side);
      expect(COVER_WORDS).toContain(s.words);
      expect(COVER_BACKDROPS).toContain(s.backdrop);
      expect(COVER_TONES).toContain(s.tone);
      expect(COVER_KEYS).toContain(s.keys);
    }
    // Every combination is a fixed point once settled.
    for (const you of COVER_YOU)
      for (const side of COVER_SIDES)
        for (const words of COVER_WORDS) {
          const s = fixStyle({ you, side, words, backdrop: "grid", behind: true });
          expect(fixStyle(s)).toEqual(s);
        }
  });

  it("describes a style in one plain line", () => {
    expect(styleSummary(fixStyle({ you: "cutout", side: "left", words: "side", backdrop: "accent", keys: "colour" }))).toBe("Cut out on the left, words beside me, accent colour, key words in the accent colour");
    expect(styleSummary(BUILT_IN_STYLES.find((s) => s.key === "behind")!.spec)).toContain("words large behind me");
    expect(styleSummary(BUILT_IN_STYLES.find((s) => s.key === "mono")!.spec)).toContain("black and white");
  });

  it("lists built-in and added styles with whether each is on, and makes unused keys for new ones", () => {
    const spec: CoverStyleSpec = fixStyle({ you: "circle", words: "bottom", backdrop: "accent" });
    const p = settings({ coverStylesOff: ["fade"], customStyles: [{ id: "c-abc123", name: "Mine", spec }] });
    const all = allCoverStyles(p);
    expect(all).toHaveLength(11);
    expect(all.find((s) => s.key === "fade")?.on).toBe(false);
    expect(all.find((s) => s.key === "c-abc123")).toMatchObject({ name: "Mine", builtIn: false, on: true });
    expect(coverStyle(p, "c-abc123")?.spec).toEqual(spec);
    expect(coverStyle(p, "missing")).toBeNull();
    const key = newStyleKey(p);
    expect(key).toMatch(/^c-[a-z0-9]{6}$/);
    expect(key).not.toBe("c-abc123");
    // A fixed random source that first gives a key already used moves on.
    let calls = 0;
    const repeat = () => (calls++ < 6 ? 0.1 : 0.9);
    const first = newStyleKey(settings({ customStyles: [] }), () => 0.1);
    const again = newStyleKey(settings({ customStyles: [{ id: first, name: "x", spec }] }), repeat);
    expect(again).not.toBe(first);
  });
});

describe("pictures for covers", () => {
  it("uses the video's own look when it shows the owner, otherwise every look, and always the photos", () => {
    const p = settings({ photos: [photo(30)] });
    expect(coverSources(p).map((s) => s.id)).toEqual([`look:${id(1)}`, `look:${id(2)}`, `photo:${id(30)}`]);
    expect(coverSources(p, id(2)).map((s) => s.id)).toEqual([`look:${id(2)}`, `photo:${id(30)}`]);
    // A look that is not ready does not stand in.
    expect(coverSources(p, id(99)).map((s) => s.id)).toEqual([`look:${id(1)}`, `look:${id(2)}`, `photo:${id(30)}`]);
  });

  it("leaves out paused or unprepared pictures", () => {
    const p = settings({ looks: [look(1, { paused: true }), look(2, { status: "waiting" })], photos: [photo(30, { status: "waiting" }), photo(31, { paused: true })] });
    expect(coverSources(p)).toEqual([]);
    expect(coverReady(p)).toBe(false);
  });

  it("needs a cut-out with its face for cut-out styles, and the whole picture for the rest", () => {
    const cutoutOnly = { id: "look:x", still: null, cutout: { assetId: id(1), face: CUT_FACE } };
    const oldLook = { id: "look:y", still: null, cutout: { assetId: id(1), face: null } };
    const stillOnly = { id: "photo:z", still: { assetId: id(2), face: STILL_FACE }, cutout: null };
    const cut = fixStyle({ you: "cutout" });
    const photoStyle = fixStyle({ you: "photo" });
    expect(sourceFits(cutoutOnly, cut)).toBe(true);
    expect(sourceFits(oldLook, cut)).toBe(false);
    expect(sourceFits(stillOnly, cut)).toBe(false);
    expect(sourceFits(stillOnly, photoStyle)).toBe(true);
    expect(sourceFits(cutoutOnly, photoStyle)).toBe(false);
  });

  it("is ready only when some style that is on has a picture that fits it", () => {
    const stillOnly = settings({ looks: [look(1, { cutoutAssetId: null, cutoutFace: null })] });
    expect(coverReady(stillOnly)).toBe(true);
    const cutoutStylesOnly = BUILT_IN_STYLES.filter((s) => s.spec.you !== "cutout").map((s) => s.key);
    expect(coverReady({ ...stillOnly, coverStylesOff: cutoutStylesOnly })).toBe(false);
    // A look prepared before the styles (a cut-out without its face, no picture) is not enough.
    expect(coverReady(settings({ looks: [look(1, { stillAssetId: null, stillFace: null, cutoutFace: null })] }))).toBe(false);
  });
});

describe("choosing a post's cover", () => {
  it("gives ten posts in a row the ten styles, in order", () => {
    const { styles } = run(settings(), Array.from({ length: 10 }, (_, i) => post(i)));
    expect(styles).toEqual(BUILT_IN_STYLES.map((s) => s.key));
  });

  it("then goes round again from the style used longest ago", () => {
    const { styles } = run(settings(), Array.from({ length: 13 }, (_, i) => post(i)));
    expect(styles.slice(10)).toEqual(["fade", "behind", "left"]);
  });

  it("skips styles that are switched off and includes the owner's own", () => {
    const spec = fixStyle({ you: "circle", words: "bottom", backdrop: "accent" });
    const p = settings({ coverStylesOff: BUILT_IN_STYLES.slice(2).map((s) => s.key), customStyles: [{ id: "c-mine01", name: "Mine", spec }] });
    expect(run(p, [post(1), post(2), post(3), post(4)]).styles).toEqual(["fade", "behind", "c-mine01", "fade"]);
  });

  it("gives a whole campaign the style of its first cover", () => {
    const campaign = id(7000);
    const { styles } = run(settings(), [post(1), post(2, campaign), post(3), post(4, campaign), post(5, campaign)]);
    expect(styles[1]).toBe("behind");
    expect(styles[3]).toBe("behind");
    expect(styles[4]).toBe("behind");
    // Posts outside the campaign carry on through the other styles.
    expect(styles[2]).toBe("left");
  });

  it("follows the owner's choice for a campaign, and goes back to automatic", () => {
    const campaign = id(7000);
    let p = withCampaignStyle(settings(), campaign, "card");
    expect(p.campaignStyles[campaign]).toBe("card");
    expect(run(p, [post(1, campaign), post(2, campaign)]).styles).toEqual(["card", "card"]);
    p = withCampaignStyle(p, campaign, "auto");
    expect(p.campaignStyles[campaign]).toBeUndefined();
    // An unknown style is not saved.
    expect(withCampaignStyle(settings(), campaign, "nope").campaignStyles[campaign]).toBeUndefined();
  });

  it("does not follow a campaign style that is off or has no picture that fits", () => {
    const campaign = id(7000);
    const p = withCampaignStyle(settings({ coverStylesOff: ["card"] }), campaign, "card");
    expect(pickCover(p, post(1, campaign))?.style.key).not.toBe("card");
  });

  it("keeps a post's cover when the video is made again", () => {
    const first = run(settings({ photos: [photo(30)] }), [post(1), post(2), post(3)]);
    const again = pickCover(first.p, post(2));
    expect(again?.style.key).toBe(first.styles[1]);
    expect(again?.source.id).toBe(first.sources[1]);
  });

  it("shares the pictures out, the one used longest ago first", () => {
    const p = settings({ looks: [look(1)], photos: [photo(30), photo(31)] });
    const { sources } = run(p, [post(1), post(2), post(3), post(4)]);
    expect(sources).toEqual([`look:${id(1)}`, `photo:${id(30)}`, `photo:${id(31)}`, `look:${id(1)}`]);
  });

  it("uses only pictures that fit the style", () => {
    // Look 1 has no picture, only a cut-out; the photo has no cut-out.
    const p = settings({ looks: [look(1, { stillAssetId: null, stillFace: null })], photos: [photo(30, { cutoutAssetId: null, cutoutFace: null })] });
    for (let i = 0; i < 10; i++) {
      const pick = pickCover(p, post(i));
      if (!pick) throw new Error("no cover");
      expect(sourceFits(pick.source, pick.style.spec)).toBe(true);
    }
  });

  it("gives no styled cover when nothing fits", () => {
    expect(pickCover(settings({ looks: [] }), post(1))).toBeNull();
    expect(pickCover(settings({ coverStylesOff: BUILT_IN_STYLES.map((s) => s.key) }), post(1))).toBeNull();
  });

  it("keeps the history through saving and reading the settings", () => {
    const { p } = run(settings(), [post(1), post(2, id(7000))]);
    const read = parsePresenter(JSON.parse(JSON.stringify(p)));
    expect(read.coverHistory).toEqual(p.coverHistory);
    expect(pickCover(read, post(3))?.style.key).toBe("left");
  });
});
