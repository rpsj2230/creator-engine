import { describe, expect, it } from "vitest";
import {
  chooseEdit,
  cleanContext,
  cleanLine,
  fitClip,
  FOOTAGE_CONTEXT_MAX,
  FOOTAGE_MODES,
  footageMode,
  narratedClipArgs,
  narrationPrompt,
  narrationScript,
  NARRATION_MAX_LINE_WORDS,
  ownerNarration,
  parseNarration,
  settleNarration,
  trimWords,
  wordsFor,
  type SeenClip,
} from "@/lib/media/footage-narration";

const clips: SeenClip[] = [
  { index: 1, seconds: 6, seen: "A desk with a laptop showing a calendar." },
  { index: 2, seconds: 4, seen: "A hand writing a list in a notebook." },
  { index: 3, seconds: 8, seen: "" },
];

describe("how footage is to be edited", () => {
  it("offers four ways and falls back to deciding itself", () => {
    expect(FOOTAGE_MODES.map((m) => m.key)).toEqual(["auto", "narrate", "talk", "montage"]);
    expect(footageMode("narrate")).toBe("narrate");
    expect(footageMode("anything else")).toBe("auto");
    expect(footageMode(null)).toBe("auto");
  });

  it("keeps a voice only when there is one, and narrates otherwise", () => {
    expect(chooseEdit("auto", true)).toBe("talk");
    expect(chooseEdit("auto", false)).toBe("narrate");
    expect(chooseEdit("talk", true)).toBe("talk");
    // Asked to keep a voice that is not there: narrate instead of failing.
    expect(chooseEdit("talk", false)).toBe("narrate");
    // The owner's wish wins over what was heard.
    expect(chooseEdit("narrate", true)).toBe("narrate");
    expect(chooseEdit("montage", true)).toBe("montage");
  });

  it("tidies what the owner wrote about the footage", () => {
    expect(cleanContext("  My   morning\r\n\n\n\nroutine  ")).toBe("My morning\n\nroutine");
    expect(cleanContext(null)).toBe("");
    expect(cleanContext("x".repeat(5000)).length).toBe(FOOTAGE_CONTEXT_MAX);
  });
});

describe("asking the writer for a narration", () => {
  it("gives every clip with its length, word limit and what was seen", () => {
    const prompt = narrationPrompt({ clips, context: "My planning routine before work.", language: "English", brandName: "The Brand" });
    expect(prompt).toContain("My planning routine before work.");
    expect(prompt).toContain(`1. (6.0s, at most ${wordsFor(6)} words) A desk with a laptop showing a calendar.`);
    expect(prompt).toContain("3. (8.0s, at most 18 words) [this clip could not be looked at]");
    expect(prompt).toContain("The original sound is not used");
    expect(prompt).toContain("no invented names, places, prices, numbers or results");
    expect(prompt).toContain('"lines": [{"clip": number, "text": string}]');
  });

  it("says so when nothing could be looked at or nothing was said", () => {
    const blind = narrationPrompt({ clips: clips.map((c) => ({ ...c, seen: "" })), context: "A trip to the hills.", language: "English", brandName: "B" });
    expect(blind).toContain("None could be looked at");
    const silent = narrationPrompt({ clips, context: "", language: "English", brandName: "B" });
    expect(silent).toContain("(nothing was given: rely on what the clips show)");
  });

  it("passes on who is reading, for Hindi", () => {
    const prompt = narrationPrompt({ clips, context: "x", language: "Hindi", brandName: "B", narratorNote: "Narrator: a woman reads this aloud." });
    expect(prompt).toContain("- Narrator: a woman reads this aloud.");
    expect(prompt).toContain("Language: Hindi.");
  });

  it("sizes a line to its clip", () => {
    expect(wordsFor(4)).toBe(9);
    expect(wordsFor(1)).toBe(6);
    expect(wordsFor(60)).toBe(NARRATION_MAX_LINE_WORDS);
  });
});

describe("reading the writer's narration", () => {
  it("reads the object asked for, even with words around it", () => {
    const reply = parseNarration('Here you go:\n{"title": "Plan the day", "caption": "Ten minutes.", "hashtags": ["#planning", "work life"], "lines": [{"clip": 1, "text": "Ten minutes decide your day."}, {"clip": 2, "text": "Write three things."}]}');
    expect(reply?.title).toBe("Plan the day");
    expect(reply?.hashtags).toEqual(["planning", "worklife"]);
    expect(reply?.lines).toEqual([{ clip: 1, text: "Ten minutes decide your day." }, { clip: 2, text: "Write three things." }]);
  });

  it("takes a bare list of sentences as one per clip", () => {
    expect(parseNarration('{"lines": ["First.", "Second."]}')?.lines).toEqual([{ clip: 1, text: "First." }, { clip: 2, text: "Second." }]);
  });

  it("is no narration when the reply is something else", () => {
    expect(parseNarration("I cannot help with that.")).toBeNull();
    expect(parseNarration('{"title": "x"}')).toBeNull();
    expect(parseNarration('{"lines": []}')).toBeNull();
    expect(parseNarration("{not json}")).toBeNull();
  });

  it("cleans a line for speaking", () => {
    expect(cleanLine('Narrator: "Ten minutes [pause] decide your day 🙂 #planning"')).toBe("Ten minutes decide your day");
    expect(cleanLine("  (softly) Start here.  ")).toBe("Start here.");
  });

  it("cuts a long line at a sentence end, or closes it", () => {
    expect(trimWords("One two three. Four five six seven eight nine ten.", 6)).toBe("One two three.");
    expect(trimWords("one two three four five six seven eight", 5)).toBe("one two three four five.");
    expect(trimWords("एक दो तीन चार पाँच छह सात", 4)).toBe("एक दो तीन चार।");
    expect(trimWords("short line", 10)).toBe("short line");
  });
});

describe("making a narration safe to record", () => {
  const reply = (lines: { clip: number; text: string }[]) => ({ title: "T", caption: "C", hashtags: ["a"], lines });

  it("keeps real clips, each once, in the writer's order", () => {
    const settled = settleNarration(reply([{ clip: 2, text: "Write three things down." }, { clip: 9, text: "No such clip here." }, { clip: 2, text: "Used twice already." }, { clip: 1, text: "Then open the calendar." }]), clips);
    expect(settled?.lines).toEqual([{ clip: 2, text: "Write three things down." }, { clip: 1, text: "Then open the calendar." }]);
  });

  it("shortens a line that would far outrun its clip", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const settled = settleNarration(reply([{ clip: 2, text: long }, { clip: 1, text: "A second line here." }]), clips);
    // Clip 2 lasts four seconds: nine words fit, half as much again is allowed.
    expect(settled?.lines[0].text.split(" ").length).toBe(14);
  });

  it("stops at the longest a short may run", () => {
    const many: SeenClip[] = Array.from({ length: 12 }, (_, i) => ({ index: i + 1, seconds: 8, seen: "x" }));
    const line = Array.from({ length: 25 }, (_, i) => `w${i}`).join(" ");
    const settled = settleNarration(reply(many.map((c) => ({ clip: c.index, text: line }))), many, { maxSeconds: 30 });
    // 30 seconds is 69 words: two lines of 25 fit, the third would pass it.
    expect(settled?.lines.length).toBe(2);
  });

  it("is no narration when too little is left", () => {
    expect(settleNarration(reply([{ clip: 1, text: "Only one line here." }]), clips)).toBeNull();
    expect(settleNarration(reply([{ clip: 1, text: "(silence)" }, { clip: 2, text: "#tag" }]), clips)).toBeNull();
    expect(settleNarration(null, clips)).toBeNull();
    // A single clip needs a single line.
    expect(settleNarration(reply([{ clip: 1, text: "Only one line here." }]), [clips[0]])?.lines.length).toBe(1);
  });

  it("writes the script as one paragraph per clip", () => {
    expect(narrationScript([{ clip: 1, text: "First line." }, { clip: 3, text: "Second line." }])).toBe("First line.\n\nSecond line.");
  });
});

describe("the owner's own edit of a narration", () => {
  const previous = [
    { clip: 2, narration: "Write three things down.", seconds: 3 },
    { clip: 1, narration: "Then open the calendar.", seconds: 3 },
  ];

  it("uses the owner's words on the same clips", () => {
    expect(ownerNarration("Write only three things.\n\nThen open the calendar.", previous)).toEqual([{ clip: 2, text: "Write only three things." }, { clip: 1, text: "Then open the calendar." }]);
  });

  it("asks the writer again when nothing changed or the parts no longer line up", () => {
    expect(ownerNarration("Write three things down.\n\nThen open the calendar.", previous)).toBeNull();
    expect(ownerNarration("One paragraph only.", previous)).toBeNull();
    expect(ownerNarration("A.\n\nB.\n\nC.", previous)).toBeNull();
    // A post that was never narrated (no clip numbers in its plan).
    expect(ownerNarration("A.\n\nB.", [{ narration: "A." }, { narration: "B!" }])).toBeNull();
    expect(ownerNarration("A.", [])).toBeNull();
  });
});

describe("making a clip last as long as its line", () => {
  it("cuts a clip that is long enough", () => {
    expect(fitClip(8, 5)).toEqual({ slow: 1, hold: 0 });
  });

  it("slows a shorter clip, and holds the last frame only when slowing is not enough", () => {
    expect(fitClip(4, 5)).toEqual({ slow: 1.25, hold: 0 });
    expect(fitClip(2, 5)).toEqual({ slow: 1.5, hold: 2 });
  });

  it("builds the FFmpeg arguments", () => {
    const cut = narratedClipArgs({ input: "in.mp4", length: 8, need: 5, fps: 30, out: "out.mp4" });
    expect(cut.join(" ")).toContain("-vf fps=30,format=yuv420p -t 5.600");
    expect(cut).toContain("-an");
    const slowed = narratedClipArgs({ input: "in.mp4", length: 2, need: 5, fps: 30, out: "out.mp4" }).join(" ");
    expect(slowed).toContain("setpts=1.5*PTS,fps=30,tpad=stop_mode=clone:stop_duration=2.800");
  });
});
