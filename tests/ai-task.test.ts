import { describe, expect, it } from "vitest";
import { AI_TASK_MAX_MS, AI_TASK_SHOW_DONE_MS, aiTaskNotice, elapsed, isRunning, parseAiTask, type AiTask } from "@/lib/ai-task-core";

const started = "2026-11-24T12:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(started) + ms);
const running: AiTask = { kind: "campaign_suggestions", state: "running", startedAt: started, finishedAt: null, message: "" };

describe("AI work running in the background", () => {
  it("says the AI is working, and for how long, while it runs", () => {
    expect(isRunning(running, at(90_000))).toBe(true);
    const notice = aiTaskNotice(running, at(90_000));
    expect(notice?.tone).toBe("working");
    expect(notice?.text).toContain("The AI is preparing new campaign suggestions (started 2 minutes ago)");
    expect(notice?.text).toContain("updates by itself");
  });

  it("does not wait for ever on work the server cut off", () => {
    expect(isRunning(running, at(AI_TASK_MAX_MS + 1000))).toBe(false);
    expect(aiTaskNotice(running, at(AI_TASK_MAX_MS + 1000))?.tone).toBe("failed");
  });

  it("shows how it ended for a while, then nothing", () => {
    const done: AiTask = { ...running, state: "done", finishedAt: "2026-11-24T12:02:00.000Z", message: "3 new suggestions ready for review below." };
    expect(aiTaskNotice(done, at(150_000))).toEqual({ tone: "done", text: "3 new suggestions ready for review below." });
    expect(aiTaskNotice(done, at(120_000 + AI_TASK_SHOW_DONE_MS + 1000))).toBeNull();
    const failed: AiTask = { ...done, state: "failed", message: "No model is available right now." };
    expect(aiTaskNotice(failed, at(150_000))).toEqual({ tone: "failed", text: "No model is available right now." });
    expect(aiTaskNotice(null, at(0))).toBeNull();
  });

  it("reads only well-formed records", () => {
    expect(parseAiTask({ kind: "profile_texts", state: "done", startedAt: started, finishedAt: started, message: "ok" })).toEqual({ kind: "profile_texts", state: "done", startedAt: started, finishedAt: started, message: "ok" });
    expect(parseAiTask({ kind: "something_else", startedAt: started })).toBeNull();
    expect(parseAiTask({ kind: "model_test", startedAt: "never" })).toBeNull();
    expect(parseAiTask({ kind: "model_test", startedAt: started })?.state).toBe("running");
  });

  it("says elapsed time in plain words", () => {
    expect(elapsed(started, at(1000))).toBe("1 second");
    expect(elapsed(started, at(45_000))).toBe("45 seconds");
    expect(elapsed(started, at(60_000))).toBe("1 minute");
    expect(elapsed(started, at(200_000))).toBe("3 minutes");
  });
});
