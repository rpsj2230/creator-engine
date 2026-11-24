import { describe, expect, it } from "vitest";
import { clipArgs, clipsFor, cutsFor, cutsSeconds, editedWords, flagSentences, footageCutArgs, isTalk, keptScript, parsePlan, parseSceneTimes, planPrompt, rulesPlan, settlePlan, similarity, toSentences, type HeardWord } from "@/lib/media/footage";

// Builds heard words from "start|text" lines, giving every word 0.3 s.
function take(lines: [number, string][]): HeardWord[] {
  return lines.flatMap(([start, text]) => text.split(" ").map((w, i) => ({ w, s: start + i * 0.3, e: start + i * 0.3 + 0.28 })));
}

// A raw take as a person records it.
const RAW: [number, string][] = [
  [0.5, "Okay, um, is this recording?"],
  [4.7, "So today I want to talk about, uh, automation."],
  [10.2, "Let me start again."],
  [13.0, "Most people waste an hour every day on emails they could sort automatically."],
  [18.7, "Here is the simple rule I use."],
  [21.7, "If an email needs no reply, it goes, it goes to"],
  [27.4, "If an email needs no reply, a filter sends it straight to a folder."],
  [33.2, "By the way, my neighbour is drilling again, sorry about the noise."],
  [38.5, "Second, I check my inbox only three times a day at fixed hours."],
  [43.5, "Third, anything that takes under two minutes gets done at once."],
  [47.6, "Try it for one week and tell me how much time you saved."],
  [52.8, "Okay, I think that's it, let me stop the recording."],
];
const words = take(RAW);
const sentences = toSentences(words);
const flags = flagSentences(sentences);
const flagged = (id: number) => flags.get(id) ?? [];

describe("telling a talk from footage without speech", () => {
  it("treats a recording that is mostly speech as a talk", () => {
    expect(isTalk(words, 57)).toBe(true);
  });
  it("treats a few stray words, or none, as footage to cut into clips", () => {
    expect(isTalk(take([[1, "hello there"]]), 40)).toBe(false);
    expect(isTalk([], 40)).toBe(false);
    // Plenty of words, but a tiny share of a long recording (someone in the background).
    expect(isTalk(take([[1, "one two three four five six seven eight nine ten eleven twelve thirteen"]]), 600)).toBe(false);
  });
});

describe("hearing sentences", () => {
  it("splits at full stops and question marks", () => {
    expect(sentences).toHaveLength(RAW.length);
    expect(sentences[3].text).toBe("Most people waste an hour every day on emails they could sort automatically.");
  });
  it("splits at a long pause even where no full stop was heard", () => {
    const heard = toSentences([...take([[0, "first thought here"]]), ...take([[5, "second thought here"]])]);
    expect(heard.map((s) => s.text)).toEqual(["first thought here", "second thought here"]);
  });
  it("does not split inside a number such as 2.5", () => {
    const heard = toSentences([{ w: "It", s: 0, e: 0.2 }, { w: "costs", s: 0.25, e: 0.5 }, { w: "2.5", s: 0.55, e: 0.9 }, { w: "dollars.", s: 0.95, e: 1.3 }]);
    expect(heard).toHaveLength(1);
  });
});

describe("marking what is not meant to be kept", () => {
  it("marks talk about the recording itself", () => {
    expect(flagged(0)).toContain("meta");
    expect(flagged(2)).toContain("meta");
    expect(flagged(11)).toContain("meta");
  });
  it("marks what was said just before “let me start again” as abandoned", () => {
    expect(flagged(1)).toContain("false_start");
  });
  it("marks a sentence that was then said again, and keeps the later take", () => {
    expect(flagged(5)).toContain("retake");
    expect(flagged(6)).toEqual([]);
  });
  it("leaves the real content alone", () => {
    for (const id of [3, 4, 6, 8, 9, 10]) expect(flagged(id), sentences[id].text).toEqual([]);
  });
  it("marks a sentence that trails away on a joining word", () => {
    const s = toSentences(take([[0, "And the reason is that the"], [6, "The reason is simple."]]));
    expect(flagSentences(s).get(0)).toBeDefined();
  });
  it("measures how alike two sentences are", () => {
    expect(similarity("If an email needs no reply it goes", "If an email needs no reply, a filter sends it")).toBeGreaterThan(0.7);
    expect(similarity("Check your inbox three times", "Try it for one week")).toBeLessThan(0.3);
  });
});

describe("choosing what to keep", () => {
  it("by rule keeps everything that is not marked, in the order it was said", () => {
    expect(rulesPlan(sentences, flags)).toEqual([3, 4, 6, 8, 9, 10]);
  });
  it("by rule stops at the longest a short may be", () => {
    const kept = rulesPlan(sentences, flags, 10);
    const length = kept.reduce((sum, id) => sum + (sentences[id].end - sentences[id].start), 0);
    expect(length).toBeLessThanOrEqual(10);
    expect(kept[0]).toBe(3);
  });
  it("uses the writer's choice, put back in spoken order", () => {
    expect(settlePlan([10, 3, 6, 4], sentences, flags)).toEqual({ keep: [3, 4, 6, 10], by: "writer" });
  });
  it("never keeps a sentence that was said again, whatever the writer chose", () => {
    expect(settlePlan([3, 5, 6, 10], sentences, flags).keep).toEqual([3, 6, 10]);
  });
  it("ignores sentence numbers that do not exist", () => {
    expect(settlePlan([3, 4, 6, 99, -1], sentences, flags).keep).toEqual([3, 4, 6]);
  });
  it("falls back to the rules when the writer kept almost nothing, or nothing usable", () => {
    expect(settlePlan([4], sentences, flags).by).toBe("rules");
    expect(settlePlan([5], sentences, flags).by).toBe("rules");
    expect(settlePlan(null, sentences, flags)).toEqual({ keep: [3, 4, 6, 8, 9, 10], by: "rules" });
  });
  it("trims a choice that runs too long from the end", () => {
    const { keep } = settlePlan([3, 4, 6, 8, 9, 10], sentences, flags, { max: 12 });
    expect(keep[0]).toBe(3);
    expect(keep.length).toBeLessThan(6);
  });
});

describe("asking the writer", () => {
  const prompt = planPrompt({ sentences, flags, target: 45, max: 75, language: "English" });
  it("lists every sentence with its number and length, and says what was already noticed", () => {
    expect(prompt).toContain("3. (");
    expect(prompt).toContain("[said again just after: drop this one]");
    expect(prompt).toContain("[about the recording, not for the audience]");
  });
  it("forbids reordering and inventing, since the video can only use what was said", () => {
    expect(prompt).toMatch(/Do not reorder, rewrite or invent/);
    expect(prompt).toMatch(/never more than 75/);
  });
  it("reads a reply, with or without text around the object", () => {
    expect(parsePlan('Sure!\n{"keep": [3, 4, 6], "title": "Tame your inbox", "caption": "Three rules.", "hashtags": ["#email", "focus time"]}')).toEqual({ keep: [3, 4, 6], title: "Tame your inbox", caption: "Three rules.", hashtags: ["email", "focustime"] });
  });
  it("treats anything else as no plan", () => {
    expect(parsePlan("I would keep sentences 3 and 4.")).toBeNull();
    expect(parsePlan('{"keep": []}')).toBeNull();
    expect(parsePlan('{"keep": "all"}')).toBeNull();
  });
});

describe("where to cut", () => {
  const cuts = cutsFor([3, 4, 6, 8, 9, 10], sentences, 57);
  it("never reaches into the words on either side", () => {
    for (const cut of cuts) {
      for (const other of sentences.filter((s) => !cut.ids.includes(s.id))) {
        expect(cut.end <= other.start || cut.start >= other.end, `${cut.ids} vs ${other.id}`).toBe(true);
      }
    }
  });
  it("gives each piece a little room before and after its words", () => {
    expect(cuts[0].start).toBeLessThan(sentences[3].start);
    expect(cuts[0].start).toBeGreaterThan(sentences[2].end);
    expect(cuts[cuts.length - 1].end).toBeGreaterThan(sentences[10].end);
  });
  it("keeps sentences that follow one another without a pause as one piece, so no cut shows", () => {
    const close = toSentences([...take([[0, "First point here."]]), ...take([[1.0, "Second point follows."]]), ...take([[9, "Later point."]])]);
    const joined = cutsFor([0, 1, 2], close, 12);
    expect(joined.map((c) => c.ids)).toEqual([[0, 1], [2]]);
  });
  it("makes a video much shorter than the recording", () => {
    expect(cutsSeconds(cuts)).toBeLessThan(57 * 0.65);
    expect(cutsSeconds(cuts)).toBeGreaterThan(10);
  });
  it("puts the kept words on the new timeline, in order, starting near zero", () => {
    const timed = editedWords(cuts, sentences);
    expect(timed[0].text).toBe("Most");
    expect(timed[0].start).toBeLessThan(0.4);
    for (let i = 1; i < timed.length; i++) expect(timed[i].start).toBeGreaterThanOrEqual(timed[i - 1].start);
    expect(timed[timed.length - 1].end).toBeLessThanOrEqual(cutsSeconds(cuts) + 0.01);
    expect(timed.map((w) => w.text)).not.toContain("um,");
  });
  it("writes out what is said in the finished video", () => {
    expect(keptScript(cuts, sentences)).toMatch(/^Most people waste an hour .* how much time you saved\.$/);
    expect(keptScript(cuts, sentences)).not.toMatch(/recording|neighbour|start again/);
  });
});

describe("the cutting command", () => {
  const cuts = cutsFor([3, 6], sentences, 57);
  const args = footageCutArgs({ input: "/t/raw.mp4", cuts, width: 1080, height: 1920, fps: 30, out: "/t/edited.mov" });
  const graph = args[args.indexOf("-filter_complex") + 1];
  it("reads only the kept pieces and joins them with their own sound", () => {
    expect(args.filter((a) => a === "-i")).toHaveLength(2);
    expect(args.join(" ")).toContain(`-ss ${cuts[0].start.toFixed(3)}`);
    expect(graph).toContain("concat=n=2:v=1:a=1");
  });
  it("fills the vertical frame and shows every other piece slightly closer, so a cut reads as a change of shot", () => {
    expect(graph).toContain("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    expect(graph.split(";")[0]).not.toContain("scale=1156");
    expect(graph.split(";")[2]).toContain("scale=1156:2054,crop=1080:1920");
  });
  it("fades the sound in and out at each join, so no click is heard", () => {
    expect(graph.match(/afade=t=in/g)).toHaveLength(2);
    expect(graph.match(/afade=t=out/g)).toHaveLength(2);
  });
  it("refuses to cut nothing", () => {
    expect(() => footageCutArgs({ input: "a", cuts: [], width: 1080, height: 1920, fps: 30, out: "b" })).toThrow();
  });
});

describe("footage without speech", () => {
  it("reads the changes of shot the detector printed", () => {
    expect(parseSceneTimes("[Parsed_showinfo_2 @ 0x1] n:0 pts:120 pts_time:4.0 duration\n[Parsed_showinfo_2 @ 0x1] n:1 pts:300 pts_time:10.5 x")).toEqual([4.0, 10.5]);
  });
  it("takes the steady middle of each shot, a few seconds long", () => {
    const clips = clipsFor([4, 10.5, 12], 20);
    expect(clips).toHaveLength(3);
    expect(clips[0].start).toBeGreaterThanOrEqual(0.25);
    expect(clips[0].end).toBeLessThanOrEqual(3.75);
    for (const c of clips) expect(c.end - c.start).toBeLessThanOrEqual(6);
    // The shot from 10.5 to 12 is too short to be worth a clip.
    expect(clips.some((c) => c.start > 10.5 && c.end < 12)).toBe(false);
  });
  it("samples one long shot at even intervals", () => {
    const clips = clipsFor([], 60);
    expect(clips.length).toBeGreaterThanOrEqual(2);
    expect(clips[0].start).toBeGreaterThan(0);
    expect(clips[clips.length - 1].end).toBeLessThanOrEqual(60);
  });
  it("keeps no more clips than asked, and nothing from footage that is too short", () => {
    expect(clipsFor(Array.from({ length: 30 }, (_, i) => (i + 1) * 4), 124, { max: 8 })).toHaveLength(8);
    expect(clipsFor([], 1.5)).toEqual([]);
  });
  it("saves a clip without sound and without cropping it", () => {
    const args = clipArgs({ input: "/t/raw.mp4", shot: { start: 2, end: 6 }, out: "/t/c.mp4" });
    expect(args).toContain("-an");
    expect(args.join(" ")).toContain("-ss 2.000 -t 4.000");
  });
});
