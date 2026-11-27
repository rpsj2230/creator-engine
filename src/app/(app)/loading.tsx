// Shown the moment another page of the app is opened, until it is ready, so
// a click never looks as if nothing happened.
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-4">
      <span className="sr-only">Loading…</span>
      <div className="h-7 w-56 rounded-lg bg-surface-2" />
      <div className="h-4 w-full max-w-xl rounded bg-surface-2" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="card h-28 bg-surface-2/60" />
        ))}
      </div>
    </div>
  );
}
