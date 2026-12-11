import { describe, expect, it } from "vitest";
import {
  addLook,
  circleLayout,
  cleanLabel,
  DEFAULT_PRESENTER,
  coverShowsOwner,
  FULL_TAIL_SECONDS,
  hookSeconds,
  LIPSYNC_FPS,
  FULL_FRAME_WORK,
  partWork,
  LIPSYNC_WORKERS,
  lipsyncPartWork,
  lipsyncPlan,
  lipsyncWorkers,
  LONG_HOOK,
  LOOK_MAX_TRIES,
  LOOK_STUCK_MINUTES,
  lookTag,
  lookWaiting,
  prepareJobs,
  MAX_LOOKS,
  nextLookToPrepare,
  parseChoice,
  parsePresenter,
  pickLook,
  PART_FRAMES,
  PART_MIN_FRAMES,
  presenterBoardArea,
  PRESENTER_CIRCLE_FOOT,
  PRESENTER_CORNERS,
  presenterNote,
  presenterReady,
  readyLooks,
  redoLook,
  removeLook,
  SHORT_HOOK,
  showsPresenter,
  usesClonedVoice,
  withLookChange,
  type PresenterLook,
  type PresenterSettings,
} from "@/lib/media/presenter-core";
import { BOARD_AREA, boardEvents, PRESENTER_BOARD_AREA } from "@/lib/media/boards";
import { CAPTION_LAYOUT, captionsAss } from "@/lib/media/captions";
import type { Board } from "@/lib/media/visual-plan";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VOICE = id(900);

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
  cutoutFace: { x: 0.5, y: 0.45, size: 0.3, width: 1080, height: 913 },
  stillAssetId: id(600 + n),
  stillFace: { x: 0.5, y: 0.25, size: 0.15, width: 1080, height: 1920 },
  error: null,
  claimedAt: null,
  tries: 1,
  preparedAt: "2026-12-01T00:00:00.000Z",
  lastUsedAt: null,
  paused: false,
  ...over,
});

const settings = (over: Partial<PresenterSettings> = {}): PresenterSettings => ({
  ...DEFAULT_PRESENTER,
  enabled: true,
  consent: true,
  voiceAssetId: VOICE,
  looks: [look(1)],
  ...over,
});

const short = { format: "short_video", language: "English" };
const long = { format: "long_video", language: "English" };

describe("parsePresenter", () => {
  it("falls back to the defaults for anything that is not an object", () => {
    expect(parsePresenter(null)).toEqual(DEFAULT_PRESENTER);
    expect(parsePresenter("on")).toEqual(DEFAULT_PRESENTER);
    expect(parsePresenter([1, 2])).toEqual(DEFAULT_PRESENTER);
  });

  it("keeps valid values and replaces invalid ones", () => {
    const p = parsePresenter({ enabled: true, consent: "yes", scope: "everything", voiceScope: "presenter", corner: "lower_right", covers: "most", voiceAssetId: "not-a-uuid" });
    expect(p.enabled).toBe(true);
    expect(p.consent).toBe(false);
    expect(p.scope).toBe("all");
    expect(p.voiceScope).toBe("presenter");
    expect(p.corner).toBe("lower_right");
    expect(p.coverShare).toBe(80);
    expect(p.voiceAssetId).toBeNull();
    expect(parsePresenter({ scope: "shorts", covers: "none" })).toMatchObject({ scope: "shorts", coverShare: 0 });
  });

  it("reads the cover share, or the older covers setting, and keeps it within 0 to 100", () => {
    expect(parsePresenter({ covers: "all" }).coverShare).toBe(100);
    expect(parsePresenter({ covers: "half" }).coverShare).toBe(80);
    expect(parsePresenter({ coverShare: 50, covers: "all" }).coverShare).toBe(50);
    expect(parsePresenter({ coverShare: 140 }).coverShare).toBe(100);
    expect(parsePresenter({ coverShare: -5 }).coverShare).toBe(0);
    expect(parsePresenter({}).coverShare).toBe(80);
  });

  it("shows the owner in every video, in their voice, on 80% of the covers by default", () => {
    expect(DEFAULT_PRESENTER).toMatchObject({ scope: "all", voiceScope: "all", coverShare: 80 });
  });

  it("keeps a look's 16:9 close-up only with both of its files", () => {
    const half = parsePresenter({ looks: [{ ...look(1), wideDataAssetId: null }] }).looks[0];
    expect(half.wideHdAssetId).toBeNull();
    expect(half.wideDataAssetId).toBeNull();
    expect(half.status).toBe("ready");
    expect(parsePresenter({ looks: [{ ...look(1), cutoutAssetId: "x" }] }).looks[0].cutoutAssetId).toBeNull();
  });

  it("drops broken and repeated looks and keeps at most the limit", () => {
    const many = Array.from({ length: MAX_LOOKS + 3 }, (_, i) => look(i + 1));
    const p = parsePresenter({ looks: [{ id: "x" }, look(1), look(1), ...many] });
    expect(p.looks).toHaveLength(MAX_LOOKS);
    expect(new Set(p.looks.map((l) => l.id)).size).toBe(MAX_LOOKS);
  });

  it("does not call a look ready without both of the worker's files", () => {
    const p = parsePresenter({ looks: [{ ...look(1), dataAssetId: null }] });
    expect(p.looks[0].status).toBe("waiting");
  });

  it("cleans labels, errors and tries", () => {
    const p = parsePresenter({ looks: [{ ...look(1), label: "  Navy   shirt  ", error: "x".repeat(400), tries: -2 }] });
    expect(p.looks[0].label).toBe("Navy shirt");
    expect(p.looks[0].error).toHaveLength(300);
    expect(p.looks[0].tries).toBe(0);
  });

  it("survives a round trip through JSON", () => {
    const p = settings({ looks: [look(1, { lastUsedAt: "2026-12-05T10:00:00.000Z" }), look(2, { paused: true })] });
    expect(parsePresenter(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
});

describe("parseChoice and cleanLabel", () => {
  it("accepts only on and off", () => {
    expect(parseChoice("on")).toBe("on");
    expect(parseChoice("off")).toBe("off");
    expect(parseChoice("yes")).toBeNull();
    expect(parseChoice(null)).toBeNull();
  });

  it("limits a label to 40 characters", () => {
    expect(cleanLabel("a".repeat(60))).toHaveLength(40);
    expect(cleanLabel(5)).toBe("");
  });
});

describe("readiness", () => {
  it("needs the switch, the owner's word, a recording and a ready look", () => {
    expect(presenterReady(settings())).toBe(true);
    expect(presenterReady(settings({ enabled: false }))).toBe(false);
    expect(presenterReady(settings({ consent: false }))).toBe(false);
    expect(presenterReady(settings({ voiceAssetId: null }))).toBe(false);
    expect(presenterReady(settings({ looks: [look(1, { status: "preparing" })] }))).toBe(false);
    expect(presenterReady(settings({ looks: [look(1, { paused: true })] }))).toBe(false);
  });

  it("counts only ready looks that are not paused", () => {
    expect(readyLooks(settings({ looks: [look(1), look(2, { paused: true }), look(3, { status: "failed" })] })).map((l) => l.id)).toEqual([id(1)]);
  });
});

describe("showsPresenter", () => {
  it("shows the owner in English short and long videos by default", () => {
    expect(showsPresenter(settings(), short)).toBe(true);
    expect(showsPresenter(settings(), { format: null, language: null })).toBe(true);
    expect(showsPresenter(settings(), long)).toBe(true);
  });

  it("in short videos only, when the owner chose that (a post can still ask)", () => {
    expect(showsPresenter(settings({ scope: "shorts" }), short)).toBe(true);
    expect(showsPresenter(settings({ scope: "shorts" }), long)).toBe(false);
    expect(showsPresenter(settings({ scope: "shorts" }), { ...long, choice: "on" })).toBe(true);
  });

  it("needs a look with its 16:9 close-up for a long video", () => {
    const old = settings({ looks: [look(1, { wideHdAssetId: null, wideDataAssetId: null })] });
    expect(showsPresenter(old, short)).toBe(true);
    expect(showsPresenter(old, long)).toBe(false);
    expect(showsPresenter(old, { ...long, choice: "on" })).toBe(false);
  });

  it("never in carousels or Hindi and Hinglish posts", () => {
    expect(showsPresenter(settings(), { format: "carousel", language: "English" })).toBe(false);
    expect(showsPresenter(settings(), { format: "long_video", language: "Hindi" })).toBe(false);
    expect(showsPresenter(settings(), { format: "short_video", language: "Hindi" })).toBe(false);
    expect(showsPresenter(settings(), { format: "short_video", language: "Hinglish" })).toBe(false);
  });

  it("follows the post's own choice", () => {
    expect(showsPresenter(settings(), { ...short, choice: "off" })).toBe(false);
    expect(showsPresenter(settings({ scope: "chosen" }), short)).toBe(false);
    expect(showsPresenter(settings({ scope: "chosen" }), { ...short, choice: "on" })).toBe(true);
  });

  it("is off when the presenter is not ready, whatever the post says", () => {
    expect(showsPresenter(settings({ looks: [] }), { ...short, choice: "on" })).toBe(false);
  });
});

describe("usesClonedVoice", () => {
  it("is used in every presenter video", () => {
    expect(usesClonedVoice(settings(), short)).toBe(true);
  });

  it("is not used elsewhere unless the owner chose every English video", () => {
    expect(usesClonedVoice(settings({ voiceScope: "presenter", scope: "shorts" }), long)).toBe(false);
    expect(usesClonedVoice(settings({ voiceScope: "presenter" }), { ...short, choice: "off" })).toBe(false);
    expect(usesClonedVoice(settings({ voiceScope: "all", scope: "shorts" }), long)).toBe(true);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { ...short, choice: "off" })).toBe(true);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { format: "carousel", language: "English" })).toBe(false);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { format: "long_video", language: "Hindi" })).toBe(false);
  });

  it("is used for every English video even before a look is ready, when chosen", () => {
    expect(usesClonedVoice(settings({ voiceScope: "all", looks: [] }), short)).toBe(true);
    expect(usesClonedVoice(settings({ voiceScope: "presenter", looks: [] }), short)).toBe(false);
  });

  it("needs the switch, the owner's word and a recording", () => {
    expect(usesClonedVoice(settings({ enabled: false, voiceScope: "all" }), short)).toBe(false);
    expect(usesClonedVoice(settings({ consent: false }), short)).toBe(false);
    expect(usesClonedVoice(settings({ voiceAssetId: null }), short)).toBe(false);
  });
});

describe("pickLook", () => {
  it("takes the look used longest ago, never-used first in the owner's order", () => {
    const p = settings({
      looks: [look(1, { lastUsedAt: "2026-12-05T00:00:00Z" }), look(2), look(3), look(4, { lastUsedAt: "2026-12-01T00:00:00Z" })],
    });
    expect(pickLook(p)?.id).toBe(id(2));
    const after = withLookChange(withLookChange(p, id(2), { lastUsedAt: "2026-12-06T00:00:00Z" }), id(3), { lastUsedAt: "2026-12-07T00:00:00Z" });
    expect(pickLook(after)?.id).toBe(id(4));
  });

  it("rotates through every look before one comes back", () => {
    let p = settings({ looks: [look(1), look(2), look(3)] });
    const seen: string[] = [];
    for (let k = 0; k < 6; k++) {
      const next = pickLook(p);
      if (!next) throw new Error("no look");
      seen.push(next.id);
      p = withLookChange(p, next.id, { lastUsedAt: new Date(Date.UTC(2026, 11, 1, k)).toISOString() });
    }
    expect(seen).toEqual([id(1), id(2), id(3), id(1), id(2), id(3)]);
  });

  it("skips paused and unprepared looks", () => {
    expect(pickLook(settings({ looks: [look(1, { paused: true }), look(2, { status: "waiting" }), look(3)] }))?.id).toBe(id(3));
    expect(pickLook(settings({ looks: [look(1, { paused: true })] }))).toBeNull();
  });
});

describe("nextLookToPrepare", () => {
  const now = new Date("2026-12-09T10:00:00Z");

  it("takes a waiting look first", () => {
    const p = settings({ looks: [look(1), look(2, { status: "waiting", tries: 0 })] });
    expect(nextLookToPrepare(p, now)?.id).toBe(id(2));
    expect(lookWaiting(p, now)).toBe(true);
  });

  it("takes again a look a worker took on long ago and never finished", () => {
    const old = new Date(now.getTime() - (LOOK_STUCK_MINUTES + 1) * 60_000).toISOString();
    const recent = new Date(now.getTime() - 10 * 60_000).toISOString();
    expect(nextLookToPrepare(settings({ looks: [look(1, { status: "preparing", claimedAt: recent })] }), now)).toBeNull();
    expect(nextLookToPrepare(settings({ looks: [look(1, { status: "preparing", claimedAt: old })] }), now)?.id).toBe(id(1));
  });

  it("counts a job for each look waiting and one for all the photos", () => {
    const old = new Date(now.getTime() - (LOOK_STUCK_MINUTES + 1) * 60_000).toISOString();
    const waiting = (n: number) => look(n, { status: "waiting", tries: 0 });
    const photo = (n: number, status: "waiting" | "ready") => ({ id: id(n), label: "P", status, stillAssetId: null, stillFace: null, cutoutAssetId: null, cutoutFace: null, error: null, claimedAt: null, tries: 0, preparedAt: null, lastUsedAt: null, paused: false });
    expect(prepareJobs(settings({ looks: [look(1)] }), now)).toBe(0);
    expect(prepareJobs(settings({ looks: Array.from({ length: 7 }, (_, i) => waiting(i + 1)) }), now)).toBe(7);
    expect(prepareJobs(settings({ looks: [waiting(1), look(2, { status: "preparing", claimedAt: old }), look(3, { paused: true, status: "waiting" })], photos: [photo(40, "waiting"), photo(41, "waiting"), photo(42, "ready")] }), now)).toBe(3);
    expect(prepareJobs(settings({ looks: [waiting(1)], enabled: false }), now)).toBe(0);
  });

  it("gives up after the last try, and leaves paused looks alone", () => {
    expect(nextLookToPrepare(settings({ looks: [look(1, { status: "waiting", tries: LOOK_MAX_TRIES })] }), now)).toBeNull();
    expect(nextLookToPrepare(settings({ looks: [look(1, { status: "waiting", tries: 0, paused: true })] }), now)).toBeNull();
  });

  it("prepares nothing until the presenter is switched on with the owner's word", () => {
    const waiting = [look(1, { status: "waiting", tries: 0 })];
    expect(nextLookToPrepare(settings({ enabled: false, looks: waiting }), now)).toBeNull();
    expect(nextLookToPrepare(settings({ consent: false, looks: waiting }), now)).toBeNull();
  });
});

describe("changes to looks", () => {
  it("adds a new look waiting to be prepared", () => {
    const p = addLook(settings({ looks: [] }), { id: id(7), label: " Yellow polo ", blur: true });
    expect(p.looks).toHaveLength(1);
    expect(p.looks[0]).toMatchObject({ id: id(7), label: "Yellow polo", blur: true, status: "waiting", tries: 0, hdAssetId: null });
  });

  it("refuses a bad id, a repeat or one too many", () => {
    const base = settings();
    expect(addLook(base, { id: "nope", label: "x", blur: false })).toBe(base);
    expect(addLook(base, { id: id(1), label: "x", blur: false })).toBe(base);
    const full = settings({ looks: Array.from({ length: MAX_LOOKS }, (_, i) => look(i + 1)) });
    expect(addLook(full, { id: id(99), label: "x", blur: false })).toBe(full);
  });

  it("removes, redoes and changes one look without touching the others", () => {
    const p = settings({ looks: [look(1), look(2, { status: "failed", tries: 3, error: "no face found" })] });
    expect(removeLook(p, id(1)).looks.map((l) => l.id)).toEqual([id(2)]);
    expect(redoLook(p, id(2)).looks[1]).toMatchObject({ status: "waiting", tries: 0, error: null });
    expect(withLookChange(p, id(1), { id: id(5), paused: true }).looks[0]).toMatchObject({ id: id(1), paused: true });
  });

  it("tags a finished video with its look", () => {
    expect(lookTag(id(3))).toBe(`look:${id(3)}`);
  });
});

describe("pickLook for a long video", () => {
  it("takes only looks with their 16:9 close-up", () => {
    const p = settings({ looks: [look(1, { wideHdAssetId: null, wideDataAssetId: null }), look(2, { lastUsedAt: "2026-12-05T00:00:00Z" })] });
    expect(pickLook(p)?.id).toBe(id(1));
    expect(pickLook(p, { wide: true })?.id).toBe(id(2));
    expect(pickLook(settings({ looks: [look(1, { wideHdAssetId: null, wideDataAssetId: null })] }), { wide: true })).toBeNull();
  });
});

describe("coverShowsOwner", () => {
  const ids = Array.from({ length: 400 }, (_, i) => id(10_000 + i * 7919));
  const voiced = { ownersVoice: true, choice: null };

  it("shows the owner on about 80% of the covers, the same answer every time for a post", () => {
    const p = settings();
    const shown = ids.filter((c) => coverShowsOwner(p, c, true, voiced)).length;
    expect(shown).toBeGreaterThan(290);
    expect(shown).toBeLessThan(350);
    for (const c of ids.slice(0, 20)) expect(coverShowsOwner(p, c, true, voiced)).toBe(coverShowsOwner(p, c, true, voiced));
  });

  it("follows the share chosen, from none to every cover", () => {
    expect(ids.every((c) => coverShowsOwner(settings({ coverShare: 100 }), c, true, voiced))).toBe(true);
    expect(ids.some((c) => coverShowsOwner(settings({ coverShare: 0 }), c, true, voiced))).toBe(false);
    const half = ids.filter((c) => coverShowsOwner(settings({ coverShare: 50 }), c, true, voiced)).length;
    expect(half).toBeGreaterThan(160);
    expect(half).toBeLessThan(240);
    // A post shown at a lower share is shown at every higher share too.
    for (const c of ids) if (coverShowsOwner(settings({ coverShare: 20 }), c, true, voiced)) expect(coverShowsOwner(settings({ coverShare: 80 }), c, true, voiced)).toBe(true);
  });

  it("needs a picture ready, the switch and the owner's word", () => {
    const all = settings({ coverShare: 100 });
    expect(coverShowsOwner(all, ids[0], false, voiced)).toBe(false);
    expect(coverShowsOwner({ ...all, enabled: false }, ids[0], true, voiced)).toBe(false);
    expect(coverShowsOwner({ ...all, consent: false }, ids[0], true, voiced)).toBe(false);
  });

  it("leaves videos voiced before the presenter, and posts set to Do not show me, with their usual cover", () => {
    const all = settings({ coverShare: 100 });
    expect(coverShowsOwner(all, ids[0], true, { ownersVoice: false, choice: null })).toBe(false);
    expect(coverShowsOwner(all, ids[0], true, { ownersVoice: false, choice: "on" })).toBe(false);
    expect(coverShowsOwner(all, ids[0], true, { ownersVoice: true, choice: "off" })).toBe(false);
    expect(coverShowsOwner(all, ids[0], true, { ownersVoice: true, choice: "on" })).toBe(true);
  });
});

describe("circleLayout", () => {
  const frame = { width: 1080, height: 1920 };

  it("places an even-sized circle under a third of the width wide, on the chosen side", () => {
    const c = circleLayout(frame, "lower_left");
    expect(c.d % 2).toBe(0);
    expect(c.d).toBe(324);
    expect(c.x).toBe(54);
    expect(circleLayout(frame, "lower_right").x).toBe(1080 - 54 - 324);
  });

  it("sits below the board and the running captions, its foot clear of the apps' name and caption lines", () => {
    const c = circleLayout(frame, "lower_left");
    expect(c.y - c.ring).toBeGreaterThan(1920 * PRESENTER_BOARD_AREA.bottom);
    // In a presenter video the captions' foot is 43% from the bottom.
    expect(c.y - c.ring).toBeGreaterThan(1920 * (1 - CAPTION_LAYOUT.presenterBottom) + 40);
    expect(c.y + c.d).toBe(Math.round(1920 * PRESENTER_CIRCLE_FOOT));
    expect(c.y + c.d + c.ring).toBeLessThan(1920 * 0.82);
  });

  it("moves the captions of a presenter video up between the board and the circle", () => {
    const style = (presenter: boolean) => captionsAss({ width: 1080, height: 1920, chunks: [], textColor: "#fff", accentColor: "#38bdf8", font: "Inter", presenter }).match(/^Style: Cap,.*$/m)?.[0].split(",") ?? [];
    const foot = 1920 - Number(style(true)[21]);
    const size = Number(style(true)[2]);
    // The words' tops stay below the board, their foot above the circle.
    expect(foot - size).toBeGreaterThan(1920 * PRESENTER_BOARD_AREA.bottom);
    expect(foot).toBeLessThan(circleLayout(frame, "lower_left").y - circleLayout(frame, "lower_left").ring);
    // Without the presenter they stay where they were.
    expect(Number(style(false)[21])).toBe(Math.round(1920 * CAPTION_LAYOUT.bottomMargin));
    // Landscape captions are not moved.
    const wide = captionsAss({ width: 1920, height: 1080, chunks: [], textColor: "#fff", accentColor: "#38bdf8", font: "Inter", presenter: true }).match(/^Style: Cap,.*$/m)?.[0].split(",") ?? [];
    expect(Number(wide[21])).toBe(Math.round(1080 * 0.08));
  });

  it("keeps the circle and its ring inside the frame", () => {
    for (const corner of PRESENTER_CORNERS) {
      const c = circleLayout(frame, corner);
      expect(c.x - c.ring).toBeGreaterThanOrEqual(0);
      expect(c.x + c.d + c.ring).toBeLessThanOrEqual(frame.width);
      expect(c.ring).toBeGreaterThanOrEqual(4);
    }
  });

  it("takes the left side by default, and an old top corner falls back to it", () => {
    expect(DEFAULT_PRESENTER.corner).toBe("lower_left");
    expect(parsePresenter({ corner: "top_left" }).corner).toBe("lower_left");
  });

  it("in a landscape frame, sits in its own column beside the board, above the captions", () => {
    const wide = { width: 1920, height: 1080 };
    for (const corner of PRESENTER_CORNERS) {
      const c = circleLayout(wide, corner);
      const area = presenterBoardArea(wide, corner);
      expect(c.d).toBe(280);
      expect(c.x - c.ring).toBeGreaterThanOrEqual(0);
      expect(c.x + c.d + c.ring).toBeLessThanOrEqual(wide.width);
      // Clear of the board's part of the width.
      if (corner === "lower_right") expect(c.x - c.ring).toBeGreaterThan(wide.width * (area.right ?? 1));
      else expect(c.x + c.d + c.ring).toBeLessThan(wide.width * (area.left ?? 0));
      // Landscape captions sit on one line, their foot 8% from the bottom.
      expect(c.y + c.d + c.ring).toBeLessThan(1080 * 0.84);
    }
  });
});

describe("hookSeconds", () => {
  it("ends a short video's hook where a scene ends between 3 and 5 seconds, nearest 4", () => {
    expect(hookSeconds([3.4, 5, 6])).toBe(3.4);
    expect(hookSeconds([1.5, 3, 6])).toBe(4.5);
    expect(hookSeconds([2, 1.6, 1.5, 9])).toBe(3.6);
    expect(hookSeconds([2, 1.2, 1.5, 9])).toBe(4.7);
    expect(hookSeconds([1, 1, 1, 1, 1, 9])).toBe(4);
  });

  it("stays within 3 to 5 seconds when no scene ends inside", () => {
    expect(hookSeconds([12, 4, 9])).toBe(SHORT_HOOK.max);
    expect(hookSeconds([1.5, 1, 9, 9])).toBe(SHORT_HOOK.min);
    expect(hookSeconds([9])).toBe(SHORT_HOOK.max);
  });

  it("runs 1 to 2 minutes in a long video, preferring the start of a chapter", () => {
    const scenes = Array.from({ length: 40 }, () => 12);
    // Scene ends every 12 s: 60, 72, ... 120. Without chapters, nearest 90 s (the earlier of a tie).
    expect(hookSeconds(scenes, { long: true })).toBe(84);
    const chapters = scenes.map((_, i) => i === 6 || i === 9);
    expect(hookSeconds(scenes, { long: true, chapters })).toBe(72);
    // A chapter before a minute does not count.
    expect(hookSeconds(scenes, { long: true, chapters: scenes.map((_, i) => i === 3) })).toBe(84);
    expect(hookSeconds([200, 200], { long: true })).toBe(LONG_HOOK.max);
  });

  it("leaves time for the circle, and is nothing without scenes", () => {
    expect(hookSeconds([2, 2])).toBeLessThanOrEqual(2.4);
    expect(hookSeconds([])).toBe(0);
    expect(hookSeconds([0, 4])).toBe(0);
  });
});

describe("lipsyncPlan", () => {
  const vertical = { width: 1080, height: 1920 };
  const wide = { width: 1920, height: 1080 };

  it("plans a short video: the hook full screen, then the circle in parts", () => {
    const plan = lipsyncPlan({ sceneSeconds: [3.8, 6, 7, 8, 9, 10, 11], frame: vertical, corner: "lower_left" });
    expect(plan.wide).toBe(false);
    expect(plan.hook).toBe(3.8);
    expect(plan.circle).toBe(324);
    expect(plan.seconds).toBe(55.8);
    const full = plan.parts.filter((p) => p.kind === "full");
    const circle = plan.parts.filter((p) => p.kind === "circle");
    expect(full).toEqual([{ part: 0, kind: "full", fps: LIPSYNC_FPS.full, start: 0, end: Math.ceil((3.8 + FULL_TAIL_SECONDS) * 30) }]);
    expect(circle[0].start).toBe(Math.floor(3.8 * LIPSYNC_FPS.circle));
    expect(circle[circle.length - 1].end).toBe(Math.ceil(55.8 * LIPSYNC_FPS.circle));
    expect(plan.parts.map((p) => p.part)).toEqual(plan.parts.map((_, i) => i));
  });

  it("covers every frame once, in parts of at most the part size", () => {
    const plan = lipsyncPlan({ sceneSeconds: Array.from({ length: 50 }, () => 10), frame: wide, corner: "lower_right" });
    expect(plan.wide).toBe(true);
    expect(plan.circle).toBe(280);
    for (const kind of ["full", "circle"] as const) {
      const parts = plan.parts.filter((p) => p.kind === kind);
      parts.forEach((p, i) => {
        expect(p.end - p.start).toBeLessThanOrEqual(PART_FRAMES);
        if (i > 0) expect(p.start).toBe(parts[i - 1].end);
      });
    }
    expect(plan.hook).toBeGreaterThanOrEqual(60);
    expect(plan.hook).toBeLessThanOrEqual(120);
    // An 8-minute video: 15 or so parts of about 45 minutes' work each.
    expect(plan.parts.length).toBeGreaterThan(10);
    for (const p of plan.parts.filter((x) => x.kind === "full")) expect(p.end - p.start).toBeLessThanOrEqual(Math.floor(PART_FRAMES / FULL_FRAME_WORK));
    expect(lipsyncWorkers(plan.parts.length)).toBe(LIPSYNC_WORKERS);
    expect(lipsyncWorkers(2)).toBe(2);
    expect(lipsyncWorkers(0)).toBe(0);
  });

  it("shares a short video among the jobs, in parts of at least the smallest size", () => {
    // 82 seconds: a 5-second hook, then the circle.
    const plan = lipsyncPlan({ sceneSeconds: [5.36, 9.4, 9.64, 9.08, 10.56, 10.56, 6.64, 8.84, 12.16], frame: vertical, corner: "lower_left" });
    const full = plan.parts.filter((p) => p.kind === "full");
    const circle = plan.parts.filter((p) => p.kind === "circle");
    // The hook stays one part (two small ones would each load the models).
    expect(full).toHaveLength(1);
    expect(circle.length).toBeGreaterThan(4);
    expect(plan.parts.length).toBeLessThanOrEqual(LIPSYNC_WORKERS);
    for (const p of circle) {
      expect(p.end - p.start).toBeGreaterThanOrEqual(PART_MIN_FRAMES);
      expect(p.end - p.start).toBeLessThan(2 * PART_MIN_FRAMES);
    }
  });

  it("counts a part's work in circle frames, a full-screen frame as more", () => {
    expect(partWork("circle", 400)).toBe(400);
    expect(partWork("full", 100)).toBe(100 * FULL_FRAME_WORK);
    expect(partWork("circle", -5)).toBe(0);
  });

  it("sizes parts so a video fits the jobs, between the smallest and the largest size", () => {
    expect(lipsyncPartWork(100, 200)).toBe(PART_MIN_FRAMES);
    expect(lipsyncPartWork(0, 0)).toBe(PART_MIN_FRAMES);
    expect(lipsyncPartWork(3000, 20000)).toBe(PART_FRAMES);
    // A video of 6 minutes: every part starts at once on a job of its own.
    const plan = lipsyncPlan({ sceneSeconds: Array.from({ length: 36 }, () => 10), frame: wide, corner: "lower_left" });
    expect(plan.parts.length).toBeLessThanOrEqual(LIPSYNC_WORKERS);
    expect(plan.parts.length).toBeGreaterThan(LIPSYNC_WORKERS - 3);
    // No hook: circle parts only.
    expect(lipsyncPartWork(0, 2000)).toBe(PART_MIN_FRAMES);
  });
});

describe("presenterNote", () => {
  it("says why a post has no presenter", () => {
    expect(presenterNote(settings({ enabled: false }), short)).toBeNull();
    expect(presenterNote(settings({ consent: false }), short)).toMatch(/confirmation/);
    expect(presenterNote(settings({ voiceAssetId: null }), short)).toMatch(/recording/);
    expect(presenterNote(settings({ looks: [] }), short)).toMatch(/no look/);
    expect(presenterNote(settings(), { format: "carousel", language: "English" })).toMatch(/short and long videos only/);
    expect(presenterNote(settings({ scope: "shorts" }), long)).toMatch(/short videos only/);
    expect(presenterNote(settings({ looks: [look(1, { wideHdAssetId: null, wideDataAssetId: null })] }), long)).toMatch(/16:9/);
    expect(presenterNote(settings(), long)).toBeNull();
    expect(presenterNote(settings(), { format: "short_video", language: "Hindi" })).toMatch(/English only/);
    expect(presenterNote(settings(), { ...short, choice: "off" })).toMatch(/switched off/);
    expect(presenterNote(settings({ scope: "chosen" }), short)).toMatch(/not switched on/);
    expect(presenterNote(settings(), short)).toBeNull();
  });
});

describe("boards in a presenter video", () => {
  const frame = { width: 1080, height: 1920 };
  const theme = { accent: "#38bdf8", text: "#ffffff", font: "Inter" };
  const boards: Board[] = [
    { type: "stat", value: "1 idea", label: "behind every chatbot you use" },
    { type: "term", term: "Token", meaning: "a piece of a word the model reads" },
    { type: "steps", title: "How it answers", items: ["Reads your words", "Guesses the next word", "Repeats", "Stops at the end"] },
    { type: "flow", items: ["Question", "Search", "Retrieve", "Answer", "Check"] },
    { type: "compare", left: { title: "Sounds", points: ["confident", "fluent"] }, right: { title: "Can still be", points: ["wrong on facts", "out of date"] } },
    { type: "table", columns: ["", "Chatbot", "Agent"], rows: [["Acts", "No", "Yes"], ["Tools", "Few", "Many"], ["Plans", "No", "Yes"]] },
    { type: "math", expression: "1 + 1 = 2", note: "simple sums" },
  ];
  // Every placed part's vertical position, and every font size.
  const ys = (events: string[]) => events.flatMap((e) => [...e.matchAll(/\\pos\(\d+,(\d+)\)/g)].map((m) => Number(m[1])));
  const sizes = (events: string[]) => events.flatMap((e) => [...e.matchAll(/\\fs(\d+)/g)].map((m) => Number(m[1])));

  it("keeps every board above the owner's circle", () => {
    const circle = circleLayout(frame, "lower_left");
    for (const board of boards) {
      const events = boardEvents(board, { start: 0, end: 6, frame, theme, area: PRESENTER_BOARD_AREA });
      const lowest = Math.max(...ys(events));
      expect(lowest, board.type).toBeLessThan(circle.y - circle.ring);
    }
  });

  it("shrinks the board to fit, and leaves other videos as they were", () => {
    for (const board of boards) {
      const normal = boardEvents(board, { start: 0, end: 6, frame, theme });
      const small = boardEvents(board, { start: 0, end: 6, frame, theme, area: PRESENTER_BOARD_AREA });
      expect(Math.max(...sizes(small)), board.type).toBeLessThan(Math.max(...sizes(normal)));
      expect(boardEvents(board, { start: 0, end: 6, frame, theme, area: BOARD_AREA })).toEqual(normal);
    }
  });

  it("in a landscape video, keeps every board out of the circle's column", () => {
    const wide = { width: 1920, height: 1080 };
    // Every horizontal position: of each text, and of each point of each drawn shape.
    const xs = (events: string[]) =>
      events.flatMap((e) => {
        if (!e.includes("\\p1")) return [...e.matchAll(/\\pos\((\d+),\d+\)/g)].map((m) => Number(m[1]));
        const path = e.slice(e.indexOf("}") + 1).replace(/\{[^}]*\}/g, " ");
        const numbers = path.split(/\s+/).filter((t) => /^-?\d+(\.\d+)?$/.test(t)).map(Number);
        return numbers.filter((_, i) => i % 2 === 0);
      });
    for (const corner of PRESENTER_CORNERS) {
      const circle = circleLayout(wide, corner);
      for (const board of boards) {
        const events = boardEvents(board, { start: 0, end: 6, frame: wide, theme, area: presenterBoardArea(wide, corner) });
        const placed = xs(events);
        if (corner === "lower_right") expect(Math.max(...placed), board.type).toBeLessThan(circle.x - circle.ring);
        else expect(Math.min(...placed), board.type).toBeGreaterThan(circle.x + circle.d + circle.ring);
      }
    }
  });

  it("draws landscape boards as before when the whole width is free", () => {
    const wide = { width: 1920, height: 1080 };
    for (const board of boards) {
      expect(boardEvents(board, { start: 0, end: 6, frame: wide, theme, area: { top: 0.13, bottom: 0.44, left: 0, right: 1 } })).toEqual(boardEvents(board, { start: 0, end: 6, frame: wide, theme }));
    }
  });
});
