// TEMPORARY (removed once the AI Decoded episodes are imported): checks
// build-session episode files before import. Skipped unless CHECK_FILE is set.
// Run: CHECK_FILE=/path/epNN.json npx vitest run tests/zz-session-check.test.ts --silent=false
import { it } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseAnswers } from "@/lib/content/batch-core";
import { lintDraft } from "@/lib/content/lint";
import { voiceScenes } from "@/lib/media/scenes";
import { placeScenes } from "@/lib/media/visual-plan";
import { parseCompanion, companionKey, linesInCode } from "@/lib/content/course-companion-core";
import { courseEpisodeOf } from "@/lib/content/series";

const AVOID = ["hack", "guru", "secret", "guaranteed", "overnight", "get rich quick", "mind-blowing", "crush it", "chatbot", "chatbots", "chat bot"];
it.skipIf(!process.env.CHECK_FILE)("session check", () => {
  const titles: Record<string, string> = JSON.parse(readFileSync(process.env.CHECK_TITLES ?? "/tmp/claude-0/-home-user/a20ff074-79f9-5cc0-92e1-3e7a25317dac/scratchpad/course/pack/titles.json", "utf8"));
  const file = process.env.CHECK_FILE ?? "";
  const raw = readFileSync(file, "utf8");
  for (const a of parseAnswers(raw)) {
    const title = titles[a.code] ?? "";
    const found = courseEpisodeOf(title);
    const build = found?.lesson.practice.kind === "build";
    const lint = lintDraft(a.draft, { format: "long_video", language: "English", hasSources: false, avoidWords: AVOID });
    const narr = voiceScenes("long_video", a.draft.script).map((s) => (s as { narration?: string; caption: string }).narration ?? s.caption);
    const comp = a.companion ? parseCompanion(JSON.stringify(a.companion), companionKey(a.draft.script), build) : null;
    const code = comp?.code ?? "";
    const placed = placeScenes(narr.map(() => ({ kind: "footage" as const, query: "x" })), narr, a.scenes, { code });
    const wanted = a.scenes.filter((s) => s.board);
    const missing = wanted.filter((s) => !placed.some((p) => p.kind === "board" && JSON.stringify(p.board) === JSON.stringify(s.board)));
    // Each board must sit on the sentence its "at" words come from (a
    // sentence ending in a short number is not split, so a board can land on
    // a neighbour while still being "placed").
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const offSentence = wanted.filter((s) => {
      const i = placed.findIndex((p) => p.kind === "board" && JSON.stringify(p.board) === JSON.stringify(s.board));
      if (i < 0) return false;
      const at = norm(s.at).slice(0, 8).join(" ");
      return !` ${norm(narr[i] ?? "").join(" ")} `.includes(` ${at} `);
    }).map((s) => s.at);
    const words = a.draft.script.split(/\s+/).filter(Boolean).length;
    const chapters = (a.draft.script.match(/^Chapter:/gm) ?? []).length;
    const text = `${a.draft.hook} ${a.draft.script} ${a.draft.caption}`;
    const banned = AVOID.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(text));
    const termsMissing = (found?.lesson.terms ?? []).map((t) => t.term).filter((t) => !a.draft.script.toLowerCase().includes(t.replace(/\s*\(.*\)$/, "").toLowerCase().split(" and ")[0]));
    let compile = "n/a";
    if (code) {
      try {
        execFileSync("python3", ["/tmp/claude-0/-home-user/a20ff074-79f9-5cc0-92e1-3e7a25317dac/scratchpad/course/pack/check_companion.py"], { input: code });
        compile = "ok";
      } catch (e) {
        compile = `FAILED: ${String((e as { stderr?: Buffer }).stderr ?? e).slice(0, 300)}`;
      }
    }
    const codeBoardsBad = a.scenes.filter((s) => s.board?.type === "code" && !linesInCode(s.board.lines, code)).map((s) => s.at);
    const longLines = code.split("\n").filter((l) => l.length > 79).length;
    const problems = [
      !title && "unknown post code",
      lint.blocking && "lint BLOCKING",
      lint.score < 95 && `lint score ${lint.score} (need 95+)`,
      banned.length && `banned words: ${banned.join(", ")}`,
      chapters > 5 && `${chapters} chapters (max 5)`,
      chapters < 3 && `${chapters} chapters (min 3)`,
      (words < 1000 || words > (build ? 1650 : 1450)) && `${words} words (need 1000-${build ? 1650 : 1450})`,
      a.draft.hook.split(/\s+/).length > 15 && "hook over 15 words",
      /\?\s*$/.test(a.draft.hook) && "hook is a question (use a bold statement)",
      missing.length && `boards not placed: ${missing.map((m) => m.at).join(" | ")}`,
      offSentence.length && `boards on another sentence than their words: ${offSentence.join(" | ")}`,
      !comp && "companion missing or fails the checks (steps 2-10, questions 2-5, build code 40-9000 chars, no keys)",
      comp && comp.questions.length !== 3 && "companion needs exactly 3 questions",
      build && compile !== "ok" && `code ${compile}`,
      longLines && `${longLines} code lines over 79 characters`,
      codeBoardsBad.length && `code boards with lines not in the code: ${codeBoardsBad.join(" | ")}`,
      termsMissing.length && `key terms not found in the script: ${termsMissing.join(", ")}`,
    ].filter(Boolean);
    console.log(`CHECK ${a.code} ${title.slice(0, 50)}\n  lint ${lint.score} [${lint.issues.map((i) => i.rule).join(",")}] | words ${words} | chapters ${chapters} | boards ${wanted.length - missing.length}/${wanted.length} | code ${compile}\n  ${problems.length ? "PROBLEMS: " + problems.join("; ") : "ALL CHECKS PASS"}`);
  }
});
