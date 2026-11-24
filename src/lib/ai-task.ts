import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AI_TASK_LABEL, isRunning, parseAiTask, type AiTask, type AiTaskKind } from "./ai-task-core";

const ACTION = "ai.task";

type Row = { id: number; details: unknown };

// The latest record of one kind of work, for a brand (and a campaign, when
// the work belongs to one).
async function latest(db: SupabaseClient, brandId: string, kind: AiTaskKind, scopeId: string): Promise<{ id: number; task: AiTask } | null> {
  const { data } = await db
    .from("audit_logs")
    .select("id, details")
    .eq("brand_id", brandId)
    .eq("action", ACTION)
    .eq("entity_id", scopeId)
    .eq("details->>kind", kind)
    .order("id", { ascending: false })
    .limit(1);
  const row = (data?.[0] as Row | undefined) ?? null;
  const task = row ? parseAiTask(row.details) : null;
  return row && task ? { id: row.id, task } : null;
}

export async function readAiTask(db: SupabaseClient, brandId: string, kind: AiTaskKind, scopeId?: string): Promise<AiTask | null> {
  return (await latest(db, brandId, kind, scopeId ?? brandId))?.task ?? null;
}

export type TaskOutcome = { ok: boolean; message: string; link?: string };

// Starts a piece of AI work in the background and returns at once. The page
// that shows the work re-reads its data every few seconds while it runs
// (AutoRefresh), so the work itself does not need to clear any page cache. The work
// carries on after the answer has gone to the browser (up to the page's
// maxDuration), records how it ended, and tells the owner through the bell.
// The same work is not started twice while it is still running.
export async function startAiTask(
  db: SupabaseClient,
  // notify: false when the work tells the owner itself.
  opts: { brandId: string; userId: string | null; kind: AiTaskKind; scopeId?: string; link: string; notify?: boolean; work: () => Promise<TaskOutcome> },
): Promise<{ started: boolean; task: AiTask }> {
  const scopeId = opts.scopeId ?? opts.brandId;
  const now = new Date();
  const current = await latest(db, opts.brandId, opts.kind, scopeId);
  if (current && isRunning(current.task, now)) return { started: false, task: current.task };

  const task: AiTask = { kind: opts.kind, state: "running", startedAt: now.toISOString(), finishedAt: null, message: "" };
  const { data: inserted, error } = await db
    .from("audit_logs")
    .insert({ brand_id: opts.brandId, actor_id: opts.userId, actor_type: opts.userId ? "user" : "system", action: ACTION, entity_type: "ai_task", entity_id: scopeId, details: task })
    .select("id")
    .single();
  if (error || !inserted) throw new Error(error?.message ?? "Could not start the work.");
  const id = (inserted as { id: number }).id;

  after(async () => {
    let outcome: TaskOutcome;
    try {
      outcome = await opts.work();
    } catch (failure) {
      outcome = { ok: false, message: failure instanceof Error ? failure.message : "The AI work failed." };
    }
    const finished: AiTask = { ...task, state: outcome.ok ? "done" : "failed", finishedAt: new Date().toISOString(), message: outcome.message.slice(0, 500) };
    await db.from("audit_logs").update({ details: finished }).eq("id", id);
    if (opts.notify === false) return;
    await db.from("notifications").insert({
      brand_id: opts.brandId,
      type: "ai",
      severity: outcome.ok ? "info" : "warning",
      title: outcome.ok ? `Ready: ${AI_TASK_LABEL[opts.kind]}` : `Could not prepare ${AI_TASK_LABEL[opts.kind]}`,
      body: outcome.message.slice(0, 300),
      link: outcome.link ?? opts.link,
    });
  });
  return { started: true, task };
}
