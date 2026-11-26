"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setWorkerActive } from "@/app/batch-actions";
import { showActionToast } from "./action-toast";

// Activate / Deactivate for the GitHub worker's open model, in place.
export function WorkerSwitch({ active }: { active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={active ? "btn-secondary" : "btn"}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          let result: { ok: boolean; message: string };
          try {
            result = await setWorkerActive(!active);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) router.refresh();
        })
      }
    >
      {pending ? (active ? "Deactivating…" : "Activating…") : active ? "Deactivate" : "Activate"}
    </button>
  );
}
