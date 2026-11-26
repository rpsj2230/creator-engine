"use client";

import { useState } from "react";
import { planPrompt } from "@/lib/content/plan-core";
import { showActionToast } from "./action-toast";

// Copies the request for a campaign plan (with what is typed in the form
// above it) to paste into a free chat app.
export function PlanCopyButton({ context, pillars, recent }: { context: string; pillars: string[]; recent: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={copied ? "btn-secondary min-h-9 px-3" : "btn min-h-9 px-3"}
      onClick={async (e) => {
        const form = e.currentTarget.form;
        if (!form) return;
        const f = new FormData(form);
        const text = planPrompt({
          context,
          pillars,
          recent,
          name: String(f.get("name") ?? ""),
          brief: String(f.get("brief") ?? ""),
          from: String(f.get("from") ?? ""),
          to: String(f.get("to") ?? ""),
          count: Math.max(1, Math.min(90, Number(f.get("count")) || 30)),
        });
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          showActionToast(true, "Copied. Paste it into a new chat in ChatGPT (or Gemini, Claude, Copilot), then paste ChatGPT's reply in the box below.");
        } catch {
          showActionToast(false, "The browser did not allow copying. Try again, or use another browser.");
        }
      }}
    >
      {copied ? "Topics prompt copied ✓" : "Copy the topics prompt"}
    </button>
  );
}
