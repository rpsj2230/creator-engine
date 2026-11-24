import { describe, expect, it } from "vitest";
import { avoidWordsIn, EMPTY_IDENTITY, hashtagList, identityChecklist, luminance, markFor, parseIdentity, voiceBrief, withBrandHashtags, withImageStyle, withSignOff, wordList } from "@/lib/brand-kit/identity";
import { lintDraft } from "@/lib/content/lint";
import { slideRenderArgs, type SlideTheme } from "@/lib/media/slides";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("parseIdentity", () => {
  it("reads nothing as nothing set", () => {
    expect(parseIdentity(null)).toEqual(EMPTY_IDENTITY);
    expect(parseIdentity("x")).toEqual(EMPTY_IDENTITY);
    expect(parseIdentity({})).toEqual(EMPTY_IDENTITY);
  });
  it("keeps valid values and drops malformed ones", () => {
    const i = parseIdentity({
      logoOnDarkAssetId: A,
      logoOnLightAssetId: "not-an-id",
      secondaryColor: "#0B1E3A",
      neutralColor: "blue",
      mission: "  Helping   people.  ",
      toneWords: "clear, warm; Practical, clear",
      avoidWords: ["hack", "guru", 7],
      brandHashtags: "#TheNRITechie, #NRILife #thenritechie",
      signOff: "Follow for more.",
      profiles: { instagram: "@thenritechie", website: 42 },
    });
    expect(i.logoOnDarkAssetId).toBe(A);
    expect(i.logoOnLightAssetId).toBeNull();
    expect(i.secondaryColor).toBe("#0b1e3a");
    expect(i.neutralColor).toBeNull();
    expect(i.mission).toBe("Helping people.");
    expect(i.toneWords).toEqual(["clear", "warm", "Practical"]);
    expect(i.avoidWords).toEqual(["hack", "guru"]);
    expect(i.brandHashtags).toEqual(["TheNRITechie", "NRILife"]);
    expect(i.profiles.instagram).toBe("@thenritechie");
    expect(i.profiles.website).toBe("");
  });
  it("cleans lists typed by a person", () => {
    expect(wordList("a, b\nc; a")).toEqual(["a", "b", "c"]);
    expect(hashtagList("#one two,#three!")).toEqual(["one", "two", "three"]);
    expect(hashtagList(Array.from({ length: 20 }, (_, n) => `t${n}`))).toHaveLength(8);
  });
});

describe("the right logo for the background", () => {
  const identity = { ...EMPTY_IDENTITY, logoOnDarkAssetId: A, logoOnLightAssetId: B };
  const kit = { watermark_asset_id: "wm", logo_asset_id: "logo" };
  it("tells a dark colour from a light one", () => {
    expect(luminance("#04050c")).toBeLessThan(0.05);
    expect(luminance("#f8fafc")).toBeGreaterThan(0.9);
  });
  it("uses the variant made for that background", () => {
    expect(markFor("#04050c", identity, kit)).toBe(A);
    expect(markFor("#f8fafc", identity, kit)).toBe(B);
  });
  it("falls back to the watermark, then the logo", () => {
    expect(markFor("#04050c", EMPTY_IDENTITY, kit)).toBe("wm");
    expect(markFor("#04050c", EMPTY_IDENTITY, { logo_asset_id: "logo" })).toBe("logo");
    expect(markFor("#04050c", EMPTY_IDENTITY, {})).toBeNull();
    // Only the light-background variant is set: a dark slide still gets the watermark.
    expect(markFor("#04050c", { ...EMPTY_IDENTITY, logoOnLightAssetId: B }, kit)).toBe("wm");
  });
});

describe("on every post", () => {
  const identity = { ...EMPTY_IDENTITY, brandHashtags: ["TheNRITechie", "NRILife"], signOff: "Follow @thenritechie for more." };
  it("adds the brand hashtags once, after the post's own", () => {
    expect(withBrandHashtags(["ai", "#nrilife"], identity)).toEqual(["ai", "nrilife", "TheNRITechie"]);
    expect(withBrandHashtags([], EMPTY_IDENTITY)).toEqual([]);
    expect(withBrandHashtags(Array.from({ length: 15 }, (_, n) => `t${n}`), identity)).toHaveLength(15);
  });
  it("adds the sign-off as the last line, unless the caption already has it", () => {
    expect(withSignOff("A caption.", identity)).toBe("A caption.\n\nFollow @thenritechie for more.");
    expect(withSignOff("A caption. follow @thenritechie for more.", identity)).toBe("A caption. follow @thenritechie for more.");
    expect(withSignOff("A caption.", EMPTY_IDENTITY)).toBe("A caption.");
  });
});

describe("voice", () => {
  const identity = { ...EMPTY_IDENTITY, mission: "Helping NRIs use AI.", toneWords: ["clear", "warm"], avoidWords: ["hack", "guru", "secret"] };
  it("tells the writer the brand's voice, and says nothing when nothing is set", () => {
    const brief = voiceBrief(identity);
    expect(brief).toContain("Helping NRIs use AI.");
    expect(brief).toContain("Tone: clear, warm.");
    expect(brief).toContain("Never use these words or phrases: hack, guru, secret.");
    expect(voiceBrief(EMPTY_IDENTITY)).toBe("");
  });
  it("finds avoided words as whole words only", () => {
    expect(avoidWordsIn("This one hack will change it.", identity)).toEqual(["hack"]);
    expect(avoidWordsIn("A hackathon is not on the list.", identity)).toEqual([]);
    expect(avoidWordsIn("Ask your Guru for the SECRET.", identity)).toEqual(["guru", "secret"]);
  });
  it("is enforced by the quality check", () => {
    const script = `${"This is a practical step you can act on today. ".repeat(12)}Tell me in the comments.`;
    const draft = { hook: "A short hook.", script, caption: "Save this.", hashtags: ["a", "b", "c"], mediaIds: [] };
    const opts = { format: "short_video", language: "English", hasSources: false };
    expect(lintDraft(draft, { ...opts, avoidWords: identity.avoidWords }).issues).toEqual([]);
    const one = lintDraft({ ...draft, caption: "Try this hack." }, { ...opts, avoidWords: identity.avoidWords });
    expect(one.issues.map((i) => [i.rule, i.severity])).toEqual([["brand_avoid", "warn"]]);
    const three = lintDraft({ ...draft, caption: "The guru's secret hack." }, { ...opts, avoidWords: identity.avoidWords });
    expect(three.blocking).toBe(true);
    // Without a list, nothing changes.
    expect(lintDraft({ ...draft, caption: "Try this hack." }, opts).issues).toEqual([]);
  });
});

describe("imagery and slides", () => {
  it("adds the brand's imagery style to an image request", () => {
    expect(withImageStyle("A laptop on a desk.", "Deep navy and cyan, soft light.")).toBe("A laptop on a desk. Brand style: Deep navy and cyan, soft light.");
    expect(withImageStyle("A laptop on a desk.", "")).toBe("A laptop on a desk.");
  });
  it("runs the slide wash towards the secondary colour when one is set", () => {
    const theme: SlideTheme = { background: "#000000", accent: "#38bdf8", text: "#ffffff", font: "Inter", label: "", handle: "", tagline: "", language: "English" };
    const graph = (t: SlideTheme) => slideRenderArgs({ assPath: "/t/s.ass", outPath: "/t/o.jpg", theme: t, barY: 400 }).join(" ");
    expect(graph({ ...theme, secondary: "#ff0000" })).not.toBe(graph(theme));
    expect(graph({ ...theme, secondary: "#ff0000" })).toContain("geq=r='0+(140)");
    expect(graph({ ...theme, secondary: "not a colour" })).toBe(graph(theme));
  });
});

describe("identityChecklist", () => {
  it("counts what is set", () => {
    const none = identityChecklist(EMPTY_IDENTITY, {});
    expect(none.every((c) => !c.done)).toBe(true);
    const some = identityChecklist({ ...EMPTY_IDENTITY, signOff: "x", brandHashtags: ["a"] }, { logo_asset_id: "l", handle: "@h" });
    expect(some.filter((c) => c.done).map((c) => c.label).sort()).toEqual(["Brand hashtags", "Caption sign-off", "Logo", "Social profiles"]);
  });
});
