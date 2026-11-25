// How the Media library is shown: what kind of thing each file is, where it
// is stored, and which files belong together (the slides of one post are one
// item). Pure, so the sorting and filtering are tested directly.

export type LibraryCategory = "photo" | "stock" | "video" | "clip" | "finished" | "cover" | "slides" | "brand" | "audio" | "document" | "note";

export const CATEGORY_LABEL: Record<LibraryCategory, string> = {
  photo: "Your photos",
  stock: "Stock photos",
  video: "Your videos",
  clip: "Clips from your footage",
  finished: "Finished videos",
  cover: "Video covers",
  slides: "Slide sets",
  brand: "Brand Kit pictures",
  audio: "Audio and voiceovers",
  document: "Documents",
  note: "Notes",
};
export const CATEGORY_ORDER: LibraryCategory[] = ["photo", "stock", "video", "clip", "finished", "cover", "slides", "brand", "audio", "document", "note"];

// The tags the system puts on files it made itself.
const FINISHED_TAG = "generated-video";
const SLIDE_TAG = "generated-slide";
const BRAND_TAG = "brand-kit";

export function categoryOf(asset: { kind: string; tags: readonly string[] | null }): LibraryCategory {
  const tags = asset.tags ?? [];
  if (tags.includes(SLIDE_TAG)) return "slides";
  if (tags.includes(FINISHED_TAG)) return "finished";
  if (tags.includes("video-cover")) return "cover";
  if (tags.includes(BRAND_TAG)) return "brand";
  if (tags.includes("stock-photo")) return "stock";
  if (asset.kind === "video") return tags.includes("clip") || tags.includes("from-footage") ? "clip" : "video";
  if (asset.kind === "image") return "photo";
  if (asset.kind === "audio") return "audio";
  if (asset.kind === "document") return "document";
  return "note";
}

// Where a file is kept, named as the owner named it on the Storage page.
export const PROVIDER_LABEL: Record<string, string> = {
  cloudflare_r2: "Cloudflare R2",
  backblaze_b2: "Backblaze B2",
  s3_compatible: "S3-compatible",
  google_drive: "Google Drive",
  box: "Box",
};
export const BUILT_IN_STORAGE = "builtin";
export const NO_FILE = "none";
export type StorageTarget = { id: string; name: string; provider: string };

export function storageKeyOf(asset: { storage_path: string | null; storage_target_id: string | null }): string {
  if (!asset.storage_path) return NO_FILE;
  return asset.storage_target_id ? `target:${asset.storage_target_id}` : BUILT_IN_STORAGE;
}

export function storageLabel(key: string, targets: StorageTarget[]): string {
  if (key === BUILT_IN_STORAGE) return "Supabase Storage (built in)";
  if (key === NO_FILE) return "Kept as text (no file)";
  const target = targets.find((t) => `target:${t.id}` === key);
  if (!target) return "A storage place that was removed";
  const provider = PROVIDER_LABEL[target.provider] ?? target.provider;
  return target.name && target.name !== provider ? `${target.name} (${provider})` : provider;
}

// ------------------------------------------------------------------ items
export type LibraryFile = {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  tags: string[];
  size: number | null;
  createdAt: string;
  mime: string | null;
  body: string | null;
};

export type LibraryItem = {
  // The file's id, or "post:<id>" for a set of slides.
  key: string;
  category: LibraryCategory;
  storageKey: string;
  title: string;
  createdAt: string;
  files: LibraryFile[];
  // For a slide set: the post the slides were drawn for.
  postId?: string;
};

type Asset = LibraryFile & { storage_path: string | null; storage_target_id: string | null };
type SlideOwner = { postId: string; title: string; order: string[] };

// One item per file, except slides: all the slides of one post are one item,
// in the post's order. Newest first.
export function libraryItems(assets: Asset[], owners: SlideOwner[]): LibraryItem[] {
  const ownerOf = new Map<string, SlideOwner>();
  for (const owner of owners) for (const id of owner.order) ownerOf.set(id, owner);
  const items: LibraryItem[] = [];
  const sets = new Map<string, LibraryItem>();
  for (const asset of assets) {
    const category = categoryOf(asset);
    const file: LibraryFile = { id: asset.id, kind: asset.kind, title: asset.title, description: asset.description, tags: asset.tags, size: asset.size, createdAt: asset.createdAt, mime: asset.mime, body: asset.body };
    const owner = category === "slides" ? ownerOf.get(asset.id) : undefined;
    if (owner) {
      const existing = sets.get(owner.postId);
      if (existing) {
        existing.files.push(file);
        if (file.createdAt > existing.createdAt) existing.createdAt = file.createdAt;
        continue;
      }
      const set: LibraryItem = { key: `post:${owner.postId}`, category, storageKey: storageKeyOf(asset), title: owner.title, createdAt: file.createdAt, files: [file], postId: owner.postId };
      sets.set(owner.postId, set);
      items.push(set);
      continue;
    }
    items.push({ key: asset.id, category, storageKey: storageKeyOf(asset), title: asset.title, createdAt: asset.createdAt, files: [file] });
  }
  for (const set of sets.values()) {
    const order = ownerOf.get(set.files[0].id)?.order ?? [];
    set.files.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
  return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

// ------------------------------------------------------------------ filters
export type LibraryFilter = { category: LibraryCategory | "all"; storage: string; query: string };

const words = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s#-]/gu, " ");

export function matches(item: LibraryItem, filter: LibraryFilter): boolean {
  if (filter.category !== "all" && item.category !== filter.category) return false;
  if (filter.storage !== "all" && item.storageKey !== filter.storage) return false;
  const query = words(filter.query).trim();
  if (!query) return true;
  const haystack = words([item.title, ...item.files.flatMap((f) => [f.title, f.description ?? "", f.tags.join(" "), f.body?.slice(0, 2000) ?? ""])].join(" "));
  return query.split(/\s+/).every((word) => haystack.includes(word.replace(/^#/, "")));
}

// How many items each choice would show, given the other choices, so a
// chip never offers an empty result without saying so.
export function counts(items: LibraryItem[], filter: LibraryFilter): { categories: Map<LibraryCategory | "all", number>; storages: Map<string, number> } {
  const categories = new Map<LibraryCategory | "all", number>();
  const storages = new Map<string, number>();
  for (const item of items) {
    if (matches(item, { ...filter, category: "all" })) {
      categories.set("all", (categories.get("all") ?? 0) + 1);
      categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
    }
    if (matches(item, { ...filter, storage: "all" })) {
      storages.set("all", (storages.get("all") ?? 0) + 1);
      storages.set(item.storageKey, (storages.get(item.storageKey) ?? 0) + 1);
    }
  }
  return { categories, storages };
}

export function formatSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// A remembered type and storage, kept only while they are still offered and
// still show at least one item; anything else falls back to everything.
export function restoreFilter(saved: Partial<LibraryFilter> | null, items: LibraryItem[], storageKeys: string[]): Pick<LibraryFilter, "category" | "storage"> {
  const category = saved?.category && (saved.category === "all" || items.some((item) => item.category === saved.category)) ? saved.category : "all";
  const storage = saved?.storage && (saved.storage === "all" || storageKeys.includes(saved.storage)) ? saved.storage : "all";
  const shows = items.some((item) => matches(item, { category, storage, query: "" }));
  return shows ? { category, storage } : { category: "all", storage: "all" };
}
