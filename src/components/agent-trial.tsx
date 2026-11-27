"use client";

import { useActionState } from "react";
import { tryAgent, type TrialState } from "@/app/ai-actions";

export function AgentTrial({ agentKey }: { agentKey: string }) {
  const [state, action, pending] = useActionState<TrialState, FormData>(tryAgent, null);
  return (
    <form action={action} className="mt-4 border-t border-border pt-4">
      <input type="hidden" name="key" value={agentKey} />
      <label className="label" htmlFor={`trial_${agentKey}`}>Try this agent</label>
      <textarea className="input" id={`trial_${agentKey}`} name="input" rows={2} required placeholder="Type a request to see how this agent responds with your brand context." />
      <button className="btn-secondary mt-2" disabled={pending}>{pending ? "Running…" : "Run"}</button>
      <div aria-live="polite">
        {state?.error && <p className="mt-3 rounded-lg border border-danger px-3 py-2 text-sm text-danger">{state.error}</p>}
        {state?.output && (
          <div className="mt-3 rounded-lg border border-border px-3 py-2">
            <p className="hint mb-2">{state.meta}</p>
            <p className="whitespace-pre-wrap text-sm">{state.output}</p>
          </div>
        )}
      </div>
    </form>
  );
}
