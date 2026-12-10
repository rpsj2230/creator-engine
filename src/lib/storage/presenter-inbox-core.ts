// The presenter's drop folder in Supabase Storage: bucket "media", folder
// "<brand id>/presenter". It is only for while the app is down: the owner
// puts their voice recording and clips there, and
// supabase/one-off/presenter-from-storage.sql adds them to the Media library.
// Once the app runs again, it moves each of them to the brand's usual
// storage (Backblaze) and empties the folder, so every file ends up in one
// place. The Media library record keeps its id, so the presenter's settings
// and looks, which point at that id, need no change.
//
// A file moves in two steps, on two runs of the upkeep: first it is copied
// and its record pointed at the copy; the original here is removed on a
// later run. Links to a file in Supabase Storage are valid for an hour at
// most, and the runs are hours apart (UPKEEP_EVERY_MINUTES.inbox in
// upkeep-core.ts, longer still when the CPU guard slows the upkeep), so a
// worker that was handed a link before the move still finds the file.
// Pure: tested directly.

// The folder's name, in any case ("presenter", "Presenter").
export const PRESENTER_INBOX = "presenter";
export const isInboxFolderName = (name: string): boolean => name.toLowerCase() === PRESENTER_INBOX;

// The longest any link to a file in Supabase Storage stays valid
// (src/lib/storage/fetch.ts and the asset routes sign for an hour at most).
export const SUPABASE_LINK_SECONDS = 3600;

// A few files a run: each is read into memory and copied in one request.
export const INBOX_MOVES_PER_RUN = 4;
// Larger files stay where they are (they still work from there). Supabase's
// free plan accepts 50 MB a file, so this matters only on a paid plan.
export const INBOX_MAX_BYTES = 300 * 1024 ** 2;

export type InboxFile = { path: string; size: number | null };
export type InboxRecord = { id: string; path: string; targetId: string | null; size: number | null; mime: string | null };
export type InboxPlan = {
  // Copied to the brand's storage now; the record is then pointed at the copy.
  move: InboxRecord[];
  // Originals whose record already points elsewhere (moved on an earlier run).
  remove: string[];
  // Not in the Media library: the SQL file was not run after the upload.
  unregistered: string[];
  // Too large to copy here; they keep working from Supabase Storage.
  tooLarge: string[];
};

// Hidden files (the dashboard's ".emptyFolderPlaceholder") are left alone,
// as the SQL file does.
export function isInboxFile(path: string): boolean {
  return /^[^/]+\/presenter\/[^/.][^/]*$/i.test(path);
}

export function presenterInboxPlan(files: InboxFile[], records: InboxRecord[], limit = INBOX_MOVES_PER_RUN): InboxPlan {
  const byPath = new Map(records.map((r) => [r.path, r]));
  const plan: InboxPlan = { move: [], remove: [], unregistered: [], tooLarge: [] };
  for (const file of files) {
    if (!isInboxFile(file.path)) continue;
    const record = byPath.get(file.path);
    if (!record) {
      plan.unregistered.push(file.path);
      continue;
    }
    if (record.targetId !== null) {
      plan.remove.push(file.path);
      continue;
    }
    const size = file.size ?? record.size ?? 0;
    if (size > INBOX_MAX_BYTES) {
      plan.tooLarge.push(file.path);
      continue;
    }
    if (plan.move.length < limit) plan.move.push({ ...record, size: size || null });
  }
  return plan;
}
