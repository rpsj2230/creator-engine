// AI work the owner asks for from a button (campaign suggestions, ideas for a
// campaign, profile texts, a test of every model) takes from a few seconds to
// a few minutes on free models. It runs in the background: the button answers
// at once, the page shows that the AI is working and updates itself, and the
// bell says when it is done. One record per piece of work, kept in the audit
// log, says how far it has got. Pure.

export type AiTaskKind = "campaign_suggestions" | "campaign_ideas" | "profile_texts" | "model_test";
export type AiTaskState = "running" | "done" | "failed";
export type AiTask = { kind: AiTaskKind; state: AiTaskState; startedAt: string; finishedAt: string | null; message: string };

export const AI_TASK_LABEL: Record<AiTaskKind, string> = {
  campaign_suggestions: "new campaign suggestions",
  campaign_ideas: "ideas for this campaign",
  profile_texts: "your profile texts",
  model_test: "a test of every model",
};

// The longest a piece of work may run (the server's own limit is 5 minutes).
// Past this, a record still marked "running" was cut off and is not waited on.
export const AI_TASK_MAX_MS = 6 * 60_000;
// How long a finished piece of work stays on the page.
export const AI_TASK_SHOW_DONE_MS = 15 * 60_000;

const KINDS = Object.keys(AI_TASK_LABEL) as AiTaskKind[];

export function parseAiTask(raw: unknown): AiTask | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || !KINDS.includes(r.kind as AiTaskKind) || typeof r.startedAt !== "string" || Number.isNaN(Date.parse(r.startedAt))) return null;
  const state: AiTaskState = r.state === "done" || r.state === "failed" ? r.state : "running";
  return { kind: r.kind as AiTaskKind, state, startedAt: r.startedAt, finishedAt: typeof r.finishedAt === "string" ? r.finishedAt : null, message: typeof r.message === "string" ? r.message.slice(0, 500) : "" };
}

export function isRunning(task: AiTask | null, now: Date): boolean {
  return Boolean(task && task.state === "running" && now.getTime() - Date.parse(task.startedAt) < AI_TASK_MAX_MS);
}

// "1 minute", "2 minutes", "40 seconds".
export function elapsed(fromIso: string, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

// What the page says about a piece of work, or null when there is nothing to say.
export function aiTaskNotice(task: AiTask | null, now: Date): { tone: "working" | "done" | "failed"; text: string } | null {
  if (!task) return null;
  const label = AI_TASK_LABEL[task.kind];
  if (isRunning(task, now)) {
    return { tone: "working", text: `The AI is preparing ${label} (started ${elapsed(task.startedAt, now)} ago). Free models usually take one to three minutes. This page updates by itself, and the bell tells you when it is done; you can keep working meanwhile.` };
  }
  if (task.state === "running") return { tone: "failed", text: `The AI did not finish ${label}: it was stopped after the server's five-minute limit. Press the button again; a different model is tried first if this one was slow.` };
  const finished = task.finishedAt ?? task.startedAt;
  if (now.getTime() - Date.parse(finished) > AI_TASK_SHOW_DONE_MS) return null;
  return task.state === "done" ? { tone: "done", text: task.message || `Done: ${label}.` } : { tone: "failed", text: task.message || `The AI could not prepare ${label}.` };
}
