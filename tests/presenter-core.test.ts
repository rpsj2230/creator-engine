import { describe, expect, it } from "vitest";
import {
  addLook,
  circleLayout,
  cleanLabel,
  DEFAULT_PRESENTER,
  hookSeconds,
  HOOK_MAX_SECONDS,
  LOOK_MAX_TRIES,
  LOOK_STUCK_MINUTES,
  lookTag,
  lookWaiting,
  MAX_LOOKS,
  nextLookToPrepare,
  parseChoice,
  parsePresenter,
  pickLook,
  PRESENTER_CORNERS,
  presenterNote,
  presenterReady,
  readyLooks,
  redoLook,
  removeLook,
  showsPresenter,
  usesClonedVoice,
  withLookChange,
  type PresenterLook,
  type PresenterSettings,
} from "@/lib/media/presenter-core";
import { BOARD_AREA, boardEvents, PRESENTER_BOARD_AREA } from "@/lib/media/boards";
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

describe("parsePresenter", () => {
  it("falls back to the defaults for anything that is not an object", () => {
    expect(parsePresenter(null)).toEqual(DEFAULT_PRESENTER);
    expect(parsePresenter("on")).toEqual(DEFAULT_PRESENTER);
    expect(parsePresenter([1, 2])).toEqual(DEFAULT_PRESENTER);
  });

  it("keeps valid values and replaces invalid ones", () => {
    const p = parsePresenter({ enabled: true, consent: "yes", scope: "everything", voiceScope: "all", corner: "lower_right", voiceAssetId: "not-a-uuid" });
    expect(p.enabled).toBe(true);
    expect(p.consent).toBe(false);
    expect(p.scope).toBe("shorts");
    expect(p.voiceScope).toBe("all");
    expect(p.corner).toBe("lower_right");
    expect(p.voiceAssetId).toBeNull();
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
  it("shows the owner in English short videos by default", () => {
    expect(showsPresenter(settings(), short)).toBe(true);
    expect(showsPresenter(settings(), { format: null, language: null })).toBe(true);
  });

  it("never in long videos, carousels or Hindi and Hinglish posts", () => {
    expect(showsPresenter(settings(), { format: "long_video", language: "English" })).toBe(false);
    expect(showsPresenter(settings(), { format: "carousel", language: "English" })).toBe(false);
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
    expect(usesClonedVoice(settings(), { format: "long_video", language: "English" })).toBe(false);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { format: "long_video", language: "English" })).toBe(true);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { ...short, choice: "off" })).toBe(true);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { format: "carousel", language: "English" })).toBe(false);
    expect(usesClonedVoice(settings({ voiceScope: "all" }), { format: "long_video", language: "Hindi" })).toBe(false);
  });

  it("is used for every English video even before a look is ready, when chosen", () => {
    expect(usesClonedVoice(settings({ voiceScope: "all", looks: [] }), short)).toBe(true);
    expect(usesClonedVoice(settings({ looks: [] }), short)).toBe(false);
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

describe("circleLayout", () => {
  const frame = { width: 1080, height: 1920 };

  it("places an even-sized circle under a third of the width wide, on the chosen side", () => {
    const c = circleLayout(frame, "lower_left");
    expect(c.d % 2).toBe(0);
    expect(c.d).toBe(324);
    expect(c.x).toBe(54);
    expect(circleLayout(frame, "lower_right").x).toBe(1080 - 54 - 324);
  });

  it("sits below the board of a presenter video and above the running captions", () => {
    const c = circleLayout(frame, "lower_left");
    expect(c.y - c.ring).toBeGreaterThan(1920 * PRESENTER_BOARD_AREA.bottom);
    // The captions' baseline is 27% from the bottom; their tallest letters reach about 66%.
    expect(c.y + c.d + c.ring).toBeLessThan(1920 * 0.655);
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
});

describe("hookSeconds", () => {
  it("is the opening scene", () => {
    expect(hookSeconds([3.4, 5, 6])).toBe(3.4);
  });

  it("takes the next scene too when the opening is very short", () => {
    expect(hookSeconds([1.5, 3, 6])).toBe(4.5);
    expect(hookSeconds([1.5, 7, 6])).toBe(1.5);
  });

  it("never runs past the limit or below zero", () => {
    expect(hookSeconds([12, 4])).toBe(HOOK_MAX_SECONDS);
    expect(hookSeconds([])).toBe(0);
    expect(hookSeconds([0, 4])).toBe(0);
  });
});

describe("presenterNote", () => {
  it("says why a post has no presenter", () => {
    expect(presenterNote(settings({ enabled: false }), short)).toBeNull();
    expect(presenterNote(settings({ consent: false }), short)).toMatch(/confirmation/);
    expect(presenterNote(settings({ voiceAssetId: null }), short)).toMatch(/recording/);
    expect(presenterNote(settings({ looks: [] }), short)).toMatch(/no look/);
    expect(presenterNote(settings(), { format: "long_video", language: "English" })).toMatch(/short videos only/);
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
});
