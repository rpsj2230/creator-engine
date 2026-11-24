import { Suspense } from "react";
import { FlashToast } from "./flash-toast";

// Shows the result of the last action, passed back in the URL, as a message
// fixed at the top of the window (see FlashToast).
export function Flash({ error, notice }: { error?: string; notice?: string }) {
  if (!error && !notice) return null;
  return (
    <Suspense fallback={null}>
      <FlashToast error={error} notice={notice} />
    </Suspense>
  );
}

export type FlashParams = Promise<{ error?: string; notice?: string }>;
