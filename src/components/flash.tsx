import { FlashCleaner } from "./flash-cleaner";

// Shows the result of the last action, passed back in the URL.
export function Flash({ error, notice }: { error?: string; notice?: string }) {
  if (!error && !notice) return null;
  return (
    <div
      role={error ? "alert" : "status"}
      className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
        error ? "border-danger text-danger" : "border-accent text-text"
      }`}
    >
      {error ?? notice}
      <FlashCleaner />
    </div>
  );
}

export type FlashParams = Promise<{ error?: string; notice?: string }>;
