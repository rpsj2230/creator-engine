import { describe, expect, it } from "vitest";
import { applyContest, hookContestPrompt, parseContest } from "@/lib/content/hook-contest";
import { TEACHING, briefText } from "@/lib/content/produce";

const draft = { hook: "Here is something about tokens.", script: "Here is something about tokens.\nA token is a piece of a word. About 1,000 tokens make 750 words.", caption: "c", hashtags: [], mediaIds: [] };

describe("the hook contest", () => {
  it("asks for five other hooks judged on clear tests", () => {
    const prompt = hookContestPrompt(draft, { language: "English" });
    expect(prompt).toContain("five other hooks");
    expect(prompt).toContain("Honest");
    expect(prompt).toContain(draft.script);
  });

  it("swaps in the winning hook, in the hook and the spoken script", () => {
    const result = parseContest(JSON.stringify({ hooks: [{ text: "Your AI reads 1,000 tokens as only 750 words", formula: "number" }, { text: "b c d", formula: "q" }], best: 1, why: "Specific number." }));
    const out = applyContest(draft, result);
    expect(out.changed).toBe(true);
    expect(out.draft.hook).toBe("Your AI reads 1,000 tokens as only 750 words");
    expect(out.draft.script.startsWith("Your AI reads 1,000 tokens as only 750 words.\nA token is")).toBe(true);
  });

  it("keeps the writer's hook when it wins, or when the winner claims a number the script lacks", () => {
    expect(applyContest(draft, parseContest('{"hooks":[{"text":"x y z","formula":"f"}],"best":0,"why":"ok"}')).changed).toBe(false);
    const invented = parseContest(JSON.stringify({ hooks: [{ text: "93% of people get tokens wrong", formula: "stat" }], best: 1 }));
    expect(applyContest(draft, invented).changed).toBe(false);
    expect(parseContest("no json")).toBeNull();
  });

  it("leaves the script alone when it does not open with its hook", () => {
    const other = { ...draft, script: "Something else first. Then the rest." };
    const result = parseContest(JSON.stringify({ hooks: [{ text: "Tokens are not words", formula: "myth" }], best: 1 }));
    expect(applyContest(other, result).changed).toBe(false);
  });
});

describe("technical posts are taught", () => {
  it("adds the teaching structure to technical briefs only", () => {
    const base = { title: "What is a vector database", pillar: "AI agents", format: "short_video", language: "English", sources: [] } as never;
    expect(briefText(base)).toContain(TEACHING);
    expect(briefText({ ...(base as object), title: "My first week in Singapore", pillar: "NRI life" } as never)).not.toContain(TEACHING);
  });
});
