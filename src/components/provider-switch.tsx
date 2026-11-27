"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setProviderActive } from "@/app/ai-actions";
import { showActionToast } from "./action-toast";

// Activate / Deactivate for one AI provider, in place. Deactivating asks
// first, because every agent stops using the provider's models.
export function ProviderSwitch({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={active ? "btn-secondary" : "btn"}
      disabled={pending}
      onClick={() => {
        if (active && !window.confirm(`Deactivate ${name}? All its models are switched off and no agent uses them until you activate it again.`)) return;
        startTransition(async () => {
          let result: { ok: boolean; message: string };
          try {
            result = await setProviderActive(id, !active);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) router.refresh();
        });
      }}
    >
      {pending ? (active ? "Deactivating…" : "Activating…") : active ? "Deactivate" : "Activate"}
    </button>
  );
}
