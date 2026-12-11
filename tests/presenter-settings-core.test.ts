import { describe, expect, it } from "vitest";
import { COVER_SHARE_DEFAULT, COVER_SHARE_STEPS, DEFAULT_PRESENTER, MAX_CUSTOM_STYLES, MAX_PHOTOS, PRESENTER_TAG, type PresenterSettings } from "@/lib/media/presenter-core";
import { allCoverStyles, BUILT_IN_STYLES, fixStyle, withCampaignStyle } from "@/lib/media/cover-style-core";
import {
  AUTO_STYLE,
  campaignStyleChoice,
  coverShareLabel,
  everyStyleOff,
  isOwnPicture,
  photoChoices,
  photoLabel,
  readCampaignStyle,
  readCoverShare,
  readStyleSpec,
  sameStyleAs,
  settledNotes,
  shareStep,
  styleField,
  withCustomStyle,
  withNewPhoto,
  withoutCustomStyle,
  withStyleOn,
} from "@/lib/media/presenter-settings-core";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CAMPAIGN = ID(900);
const base: PresenterSettings = { ...DEFAULT_PRESENTER, enabled: true, consent: true };
const counter = () => {
  let i = 0;
  return () => ((i += 1) * 0.0137) % 1;
};

describe("cover share", () => {
  it("accepts the steps only, else the default", () => {
    for (const s of COVER_SHARE_STEPS) expect(readCoverShare(String(s))).toBe(s);
    expect(readCoverShare("33")).toBe(COVER_SHARE_DEFAULT);
    expect(readCoverShare("")).toBe(COVER_SHARE_DEFAULT);
    expect(readCoverShare(null)).toBe(COVER_SHARE_DEFAULT);
    expect(readCoverShare("abc")).toBe(COVER_SHARE_DEFAULT);
  });

  it("labels the default and the ends", () => {
    expect(coverShareLabel(80)).toBe("80% (default)");
    expect(coverShareLabel(50)).toBe("50%");
    expect(coverShareLabel(0)).toMatch(/^0%/);
    expect(coverShareLabel(100)).toMatch(/^100%/);
  });

  it("shows a saved share on the nearest step", () => {
    expect(shareStep(80)).toBe(80);
    expect(shareStep(33)).toBe(20);
    expect(shareStep(40)).toBe(50);
    expect(shareStep(97)).toBe(100);
  });
});

describe("a style from the form", () => {
  const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;

  it("reads every part and settles them", () => {
    const spec = readStyleSpec(form({ [styleField("you")]: "split", [styleField("words")]: "top", [styleField("tone")]: "mono", [styleField("keys")]: "colour" }));
    expect(spec).toEqual(fixStyle({ you: "split", words: "top", tone: "mono", keys: "colour" }));
    expect(spec.words).toBe("bottom");
  });

  it("keeps words behind only where they can be drawn", () => {
    const on = readStyleSpec(form({ [styleField("you")]: "cutout", [styleField("side")]: "center", [styleField("words")]: "top", [styleField("behind")]: "on" }));
    expect(on.behind).toBe(true);
    const off = readStyleSpec(form({ [styleField("you")]: "circle", [styleField("behind")]: "on" }));
    expect(off.behind).toBe(false);
  });

  it("ignores values that are not parts", () => {
    const spec = readStyleSpec(form({ [styleField("you")]: "<script>", [styleField("tone")]: "sepia" }));
    expect(spec).toEqual(fixStyle({}));
  });

  it("says what was settled", () => {
    const raw = { you: "circle", side: "left", words: "side", backdrop: "accent", behind: true };
    const notes = settledNotes(raw, fixStyle(raw));
    expect(notes.some((n) => n.startsWith("Where you stand"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Where the words go"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Words large behind me"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Behind you"))).toBe(false);
    const photo = { you: "photo", backdrop: "grid" };
    expect(settledNotes(photo, fixStyle(photo))).toEqual(["Behind you: not used, the picture fills the cover."]);
    const fine = { you: "cutout", side: "left", words: "side", backdrop: "accent" };
    expect(settledNotes(fine, fixStyle(fine))).toEqual([]);
  });

  it("finds a style that draws the same", () => {
    const card = BUILT_IN_STYLES.find((s) => s.key === "card")!;
    expect(sameStyleAs(BUILT_IN_STYLES, card.spec)).toBe(card.name);
    expect(sameStyleAs(BUILT_IN_STYLES, card.spec, "card")).toBeNull();
  });
});

describe("added styles", () => {
  const spec = { you: "cutout", side: "right", words: "side", backdrop: "grid", tone: "duotone", keys: "colour" };

  it("adds one with a new key and its parts settled", () => {
    const r = withCustomStyle(base, { name: "  Navy   poster ", spec: { ...spec, behind: true } }, counter());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.name).toBe("Navy poster");
    expect(r.key).toMatch(/^c-[0-9a-z]{6}$/);
    expect(r.settings.customStyles).toEqual([{ id: r.key, name: "Navy poster", spec: { ...fixStyle(spec) } }]);
    expect(allCoverStyles(r.settings).find((s) => s.key === r.key)?.on).toBe(true);
  });

  it("needs a name not already used", () => {
    expect(withCustomStyle(base, { name: "   ", spec })).toEqual({ ok: false, error: expect.stringMatching(/Name the style/) });
    const clash = withCustomStyle(base, { name: "poster CARD", spec });
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error).toMatch(/Poster card/);
  });

  it("changes an added style, never a built-in one", () => {
    const added = withCustomStyle(base, { name: "Mine", spec }, counter());
    if (!added.ok) throw new Error(added.error);
    const edited = withCustomStyle(added.settings, { id: added.key, name: "Mine", spec: { you: "card" } });
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.settings.customStyles).toHaveLength(1);
      expect(edited.settings.customStyles[0].spec).toEqual({ ...fixStyle({ you: "card" }) });
    }
    expect(withCustomStyle(added.settings, { id: "card", name: "Poster card 2", spec }).ok).toBe(false);
    expect(withCustomStyle(added.settings, { id: "c-zzzzzz", name: "Other", spec }).ok).toBe(false);
    expect(withCustomStyle(added.settings, { id: "../x", name: "Other", spec }).ok).toBe(false);
  });

  it("stops at the limit", () => {
    let p = base;
    const random = counter();
    for (let i = 0; i < MAX_CUSTOM_STYLES; i++) {
      const r = withCustomStyle(p, { name: `Style ${i}`, spec }, random);
      if (!r.ok) throw new Error(r.error);
      p = r.settings;
    }
    const over = withCustomStyle(p, { name: "One more", spec }, random);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toMatch(String(MAX_CUSTOM_STYLES));
  });

  it("removes one, and campaigns that used it take turns again", () => {
    const added = withCustomStyle(base, { name: "Mine", spec }, counter());
    if (!added.ok) throw new Error(added.error);
    let p = withCampaignStyle(added.settings, CAMPAIGN, added.key);
    p = withStyleOn(p, added.key, false)!;
    expect(p.campaignStyles[CAMPAIGN]).toBe(added.key);
    const gone = withoutCustomStyle(p, added.key);
    expect(gone.customStyles).toEqual([]);
    expect(gone.coverStylesOff).toEqual([]);
    expect(gone.campaignStyles).toEqual({});
  });
});

describe("styles on and off", () => {
  it("switches any style there is", () => {
    const off = withStyleOn(base, "fade", false)!;
    expect(off.coverStylesOff).toEqual(["fade"]);
    expect(withStyleOn(off, "fade", false)!.coverStylesOff).toEqual(["fade"]);
    expect(withStyleOn(off, "fade", true)!.coverStylesOff).toEqual([]);
    expect(withStyleOn(base, "nope", false)).toBeNull();
    expect(withStyleOn(base, "", false)).toBeNull();
  });

  it("drops keys of styles no longer there", () => {
    const p = { ...base, coverStylesOff: ["c-gone00", "mono"] };
    expect(withStyleOn(p, "fade", false)!.coverStylesOff).toEqual(["mono", "fade"]);
  });

  it("knows when every style is off", () => {
    expect(everyStyleOff(base)).toBe(false);
    expect(everyStyleOff({ ...base, coverStylesOff: BUILT_IN_STYLES.map((s) => s.key) })).toBe(true);
  });
});

describe("a campaign's style", () => {
  it("offers Automatic and every style that is on", () => {
    const p = withStyleOn(base, "mono", false)!;
    const choice = campaignStyleChoice(p, CAMPAIGN);
    expect(choice.current).toBe(AUTO_STYLE);
    expect(choice.options[0]).toEqual({ value: AUTO_STYLE, label: "Automatic (takes turns)" });
    expect(choice.options.map((o) => o.value)).not.toContain("mono");
    expect(choice.options).toHaveLength(BUILT_IN_STYLES.length);
  });

  it("shows the saved style even when switched off since", () => {
    const p = withStyleOn(withCampaignStyle(base, CAMPAIGN, "mono"), "mono", false)!;
    const choice = campaignStyleChoice(p, CAMPAIGN);
    expect(choice.current).toBe("mono");
    expect(choice.options.at(-1)?.label).toMatch(/switched off/);
  });

  it("accepts Automatic, a style that is on, or the one saved", () => {
    const p = withStyleOn(withCampaignStyle(base, CAMPAIGN, "mono"), "mono", false)!;
    expect(readCampaignStyle(p, CAMPAIGN, "auto")).toBe("auto");
    expect(readCampaignStyle(p, CAMPAIGN, "card")).toBe("card");
    expect(readCampaignStyle(p, CAMPAIGN, "mono")).toBe("mono");
    expect(readCampaignStyle(p, ID(901), "mono")).toBeNull();
    expect(readCampaignStyle(p, CAMPAIGN, "nope")).toBeNull();
    expect(readCampaignStyle(p, CAMPAIGN, null)).toBeNull();
  });
});

describe("photos for covers", () => {
  const owner = "11111111-1111-4111-8111-111111111111";

  it("offers the owner's own pictures only", () => {
    expect(isOwnPicture({ tags: [], uploaded_by: owner })).toBe(true);
    expect(isOwnPicture({ tags: null, uploaded_by: null })).toBe(true);
    expect(isOwnPicture({ tags: ["generated-slide"], uploaded_by: null })).toBe(false);
    expect(isOwnPicture({ tags: ["brand-kit"], uploaded_by: owner })).toBe(false);
    // Dropped in the presenter's folder by the owner.
    expect(isOwnPicture({ tags: [PRESENTER_TAG], uploaded_by: owner })).toBe(true);
    // The worker's own files.
    expect(isOwnPicture({ tags: [PRESENTER_TAG], uploaded_by: null })).toBe(false);
    expect(isOwnPicture({ tags: [PRESENTER_TAG, `look:${ID(1)}`], uploaded_by: owner })).toBe(false);
    expect(isOwnPicture({ tags: [PRESENTER_TAG, `photo:${ID(1)}`], uploaded_by: null })).toBe(false);
  });

  it("leaves out photos already added", () => {
    const p = { ...base, photos: [] };
    const added = withNewPhoto(p, { id: ID(1), label: "Studio" });
    if (!added.ok) throw new Error(added.error);
    const pictures = [
      { id: ID(1), title: "studio.jpg", tags: [], uploaded_by: owner },
      { id: ID(2), title: "garden.jpg", tags: [], uploaded_by: owner },
      { id: ID(3), title: "slide-1.png", tags: ["generated-slide"], uploaded_by: null },
    ];
    expect(photoChoices(pictures, added.settings)).toEqual([{ id: ID(2), title: "garden.jpg" }]);
  });

  it("names a photo from the owner's words or the file", () => {
    expect(photoLabel("  Blue   jacket ", "x.jpg")).toBe("Blue jacket");
    expect(photoLabel("", "IMG_2041.JPEG")).toBe("IMG_2041");
    expect(photoLabel(null, "")).toBe("Photo");
  });

  it("needs the owner's confirmation, no repeats and room", () => {
    expect(withNewPhoto({ ...base, consent: false }, { id: ID(1), label: "A" })).toEqual({ ok: false, error: expect.stringMatching(/confirmation/) });
    const once = withNewPhoto(base, { id: ID(1), label: "A" });
    if (!once.ok) throw new Error(once.error);
    expect(once.settings.photos[0]).toMatchObject({ id: ID(1), label: "A", status: "waiting", paused: false });
    expect(withNewPhoto(once.settings, { id: ID(1), label: "A" }).ok).toBe(false);
    let p = base;
    for (let i = 0; i < MAX_PHOTOS; i++) {
      const r = withNewPhoto(p, { id: ID(i + 1), label: `P${i}` });
      if (!r.ok) throw new Error(r.error);
      p = r.settings;
    }
    const over = withNewPhoto(p, { id: ID(99), label: "More" });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toMatch(String(MAX_PHOTOS));
    expect(withNewPhoto(base, { id: "not-a-uuid", label: "A" }).ok).toBe(false);
  });
});
