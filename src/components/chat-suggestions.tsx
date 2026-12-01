"use client";

import { useState, useTransition } from "react";
import { importChatSuggestions, makeSuggestionsPrompt } from "@/app/chat-suggest-actions";
import { InPlaceForm } from "./in-place-form";
import { showActionToast } from "./action-toast";

// Campaign suggestions from ChatGPT, without AI in the app: make the prompt
// (it carries the brand's memory, research, what has been made and the
// trends to check), copy it into ChatGPT, paste the reply back.
export function ChatSuggestions() {
  const [direction, setDirection] = useState("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const make = () =>
    startTransition(async () => {
      let result: { ok: boolean; message: string; prompt?: string };
      try {
        result = await makeSuggestionsPrompt(direction);
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      if (result.ok && result.prompt) {
        setPrompt(result.prompt);
        setCopied(false);
      }
    });

  const copy = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      showActionToast(true, "Copied. Paste it into a new chat in ChatGPT, then paste its whole reply in the box below.");
    } catch {
      showActionToast(false, "The browser did not allow copying. Open “Show the prompt” and copy it from there.");
    }
  };

  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold">Suggest with ChatGPT instead (free, no AI in the app)</summary>
      <div className="mt-3 space-y-3">
        <p className="hint">
          The prompt carries your Brand Brain (niche, voice, your verified background), the latest news the app follows, every post made or planned,
          how each pillar is covered, upcoming festivals and the concepts still to explain; ChatGPT also checks the last two weeks&apos; trends if it
          can search the web. Its suggestions appear above, marked ChatGPT; accepting one plans its posts, written with ChatGPT.
        </p>
        <div>
          <label className="label" htmlFor="chat-direction">What should the campaigns be about? (optional)</label>
          <textarea
            className="input"
            id="chat-direction"
            rows={2}
            maxLength={1500}
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            placeholder="Leave empty to let ChatGPT choose from everything above. Or e.g. a series explaining RAG step by step, with carousels."
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={prompt ? "btn-secondary min-h-9 px-3" : "btn min-h-9 px-3"} disabled={pending} onClick={make}>
            {pending ? "Making the prompt…" : prompt ? "Make it again" : "1. Make the prompt"}
          </button>
          {prompt && (
            <button type="button" className={copied ? "btn-secondary min-h-9 px-3" : "btn min-h-9 px-3"} onClick={copy}>
              {copied ? "Prompt copied ✓" : "2. Copy the prompt"}
            </button>
          )}
        </div>
        {prompt && (
          <details>
            <summary className="hint cursor-pointer">Show the prompt</summary>
            <textarea className="input mt-2 font-mono text-xs" rows={10} readOnly value={prompt} />
          </details>
        )}
        <InPlaceForm action={importChatSuggestions} className="space-y-2 border-t border-border pt-3" submitLabel="3. Save the suggestions" resetOnSuccess>
          <label className="label" htmlFor="chat-answers">ChatGPT&apos;s reply</label>
          <textarea className="input font-mono text-xs" id="chat-answers" name="answers" rows={4} required placeholder='Paste the whole reply here. It starts with {"campaigns"' />
        </InPlaceForm>
      </div>
    </details>
  );
}
