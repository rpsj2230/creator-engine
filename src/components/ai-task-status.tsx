import { aiTaskNotice, isRunning, type AiTask } from "@/lib/ai-task-core";
import { AutoRefresh } from "./auto-refresh";

// What the AI is doing in the background for this page: working (with the
// page updating itself), done, or failed with the reason.
export function AiTaskStatus({ task }: { task: AiTask | null }) {
  const now = new Date();
  const notice = aiTaskNotice(task, now);
  if (!notice) return null;
  const working = isRunning(task, now);
  return (
    <div role="status" aria-live="polite" className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm ${notice.tone === "working" ? "border-accent" : notice.tone === "failed" ? "border-danger" : "border-border"}`}>
      {working && <span className="ai-spinner mt-0.5 shrink-0" aria-hidden="true" />}
      <p className={notice.tone === "failed" ? "text-danger" : ""}>{notice.text}</p>
      {working && <AutoRefresh seconds={8} />}
    </div>
  );
}
