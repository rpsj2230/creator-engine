"use client";

import { useEffect, useRef, useState } from "react";
import { planPrompt, recentFor } from "@/lib/content/plan-core";
import type { PlanEvent } from "@/lib/campaigns/seasonal";
import { showActionToast } from "./action-toast";

// Copies the request for a campaign plan (with what is typed in the form
// above it) to paste into a free chat app. When the form's "replace" box is
// ticked, the posts about to be replaced (`replaceTitles`) are left out of
// the "do not repeat" list, so ChatGPT may plan those subjects again.
export function PlanCopyButton({ context, pillars, recent, replaceTitles = [], events = [], seriesTitles = [] }: { context: string; pillars: string[]; recent: string[]; replaceTitles?: string[]; events?: PlanEvent[]; seriesTitles?: string[] }) {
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
          recent: recentFor(recent, f.get("replace") === "1", replaceTitles),
          name: String(f.get("name") ?? ""),
          brief: String(f.get("brief") ?? ""),
          from: String(f.get("from") ?? ""),
          to: String(f.get("to") ?? ""),
          count: Math.max(1, Math.min(90, Number(f.get("count")) || 30)),
          events,
          seriesTitles,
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

// "Start again": replace the campaign's posts that are not approved yet. Ticking
// it also sets "How many posts" to what the campaign then needs.
export function ReplaceChoice({ replaceable, addCount, replaceCount }: { replaceable: number; addCount: number; replaceCount: number }) {
  const [on, setOn] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  // The form clears itself after the posts are made: the box is unticked too,
  // so a second paste adds instead of replacing the posts just created.
  useEffect(() => {
    const form = box.current?.form;
    if (!form) return;
    const off = () => setOn(false);
    form.addEventListener("reset", off);
    return () => form.removeEventListener("reset", off);
  }, []);
  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${on ? "border-danger" : "border-border"}`}>
      <label className="flex items-start gap-2">
        <input
          ref={box}
          type="checkbox"
          name="replace"
          value="1"
          className="mt-1"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            const count = e.target.form?.elements.namedItem("count");
            if (count instanceof HTMLInputElement) count.value = String(e.target.checked ? replaceCount : addCount);
          }}
        />
        <span>
          <span className="font-medium">Start again:</span> replace this campaign&apos;s {replaceable} post{replaceable === 1 ? "" : "s"} not approved yet with the new
          topics.
        </span>
      </label>
      {on && (
        <p className="hint mt-1 pl-6">
          When you press Create the posts, those {replaceable} post{replaceable === 1 ? " is" : "s are"} deleted (with any script already in them) and the new
          topics take their place. Approved and published posts stay. Copy the topics prompt again after ticking this: it then lets ChatGPT reuse the old
          subjects if they are still good.
        </p>
      )}
    </div>
  );
}
