"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { showActionToast } from "./action-toast";

// A form that is sent without reloading the page: a message confirms the
// result and the page's data updates where the owner is. Its submit button
// shows "Saving…" while it is sent.
export function InPlaceForm({ action, className, children, submitLabel, resetOnSuccess = false }: { action: (formData: FormData) => Promise<{ ok: boolean; message: string }>; className?: string; children: ReactNode; submitLabel: string; resetOnSuccess?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        startTransition(async () => {
          let result: { ok: boolean; message: string };
          try {
            result = await action(data);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) {
            if (resetOnSuccess) form.reset();
            router.refresh();
          }
        });
      }}
    >
      {children}
      <button className="btn" disabled={pending}>
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
