import { describe, expect, it } from "vitest";
import { categoryOf, counts, formatSize, libraryItems, matches, restoreFilter, storageKeyOf, storageLabel, type LibraryFilter } from "@/lib/media/library-view";

const asset = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "image",
  title: `File ${id}`,
  description: null as string | null,
  tags: [] as string[],
  size: 1000,
  createdAt: `2026-11-2${id.length}T10:00:00Z`,
  mime: "image/png",
  body: null as string | null,
  storage_path: `brand/${id}.png`,
  storage_target_id: null as string | null,
  ...over,
});

const all: LibraryFilter = { category: "all", storage: "all", query: "" };

describe("what each file in the library is", () => {
  it("tells the owner's files from the ones the system made", () => {
    expect(categoryOf({ kind: "image", tags: [] })).toBe("photo");
    expect(categoryOf({ kind: "video", tags: ["travel"] })).toBe("video");
    expect(categoryOf({ kind: "video", tags: ["clip", "from-footage"] })).toBe("clip");
    expect(categoryOf({ kind: "video", tags: ["generated-video"] })).toBe("finished");
    expect(categoryOf({ kind: "image", tags: ["generated-slide"] })).toBe("slides");
    expect(categoryOf({ kind: "image", tags: ["brand-kit", "cover"] })).toBe("brand");
    expect(categoryOf({ kind: "audio", tags: [] })).toBe("audio");
    expect(categoryOf({ kind: "document", tags: [] })).toBe("document");
    expect(categoryOf({ kind: "text", tags: null })).toBe("note");
  });

  it("names where each file is kept, as the owner named the storage", () => {
    const targets = [{ id: "t1", name: "My R2 bucket", provider: "cloudflare_r2" }, { id: "t2", name: "Google Drive", provider: "google_drive" }];
    expect(storageKeyOf({ storage_path: "a.png", storage_target_id: null })).toBe("builtin");
    expect(storageKeyOf({ storage_path: "a.png", storage_target_id: "t1" })).toBe("target:t1");
    expect(storageKeyOf({ storage_path: null, storage_target_id: null })).toBe("none");
    expect(storageLabel("builtin", targets)).toBe("Supabase Storage (built in)");
    expect(storageLabel("target:t1", targets)).toBe("My R2 bucket (Cloudflare R2)");
    expect(storageLabel("target:t2", targets)).toBe("Google Drive");
    expect(storageLabel("target:gone", targets)).toBe("A storage place that was removed");
    expect(storageLabel("none", targets)).toBe("Kept as text (no file)");
  });
});

describe("the slides of one post", () => {
  it("are one item, in the post's order", () => {
    const slides = ["s3", "s1", "s2"].map((id) => asset(id, { tags: ["generated-slide"] }));
    const items = libraryItems([asset("photo"), ...slides], [{ postId: "p1", title: "Slides: Five AI tools", order: ["s1", "s2", "s3"] }]);
    expect(items).toHaveLength(2);
    const set = items.find((item) => item.key === "post:p1")!;
    expect(set.category).toBe("slides");
    expect(set.title).toBe("Slides: Five AI tools");
    expect(set.postId).toBe("p1");
    expect(set.files.map((f) => f.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("a slide that belongs to no post stays on its own", () => {
    const items = libraryItems([asset("lone", { tags: ["generated-slide"] })], []);
    expect(items.map((item) => item.key)).toEqual(["lone"]);
  });
});

describe("filters", () => {
  const items = libraryItems(
    [
      asset("a", { title: "Office desk", tags: ["laptop"] }),
      asset("bb", { kind: "video", title: "Morning walk", storage_target_id: "t1", description: "Walking to the MRT in Singapore" }),
      asset("ccc", { kind: "text", title: "Script ideas", body: "Three AI tools for busy people", storage_path: null }),
    ],
    [],
  );

  it("by type, storage and words", () => {
    expect(items.filter((item) => matches(item, { ...all, category: "video" })).map((i) => i.key)).toEqual(["bb"]);
    expect(items.filter((item) => matches(item, { ...all, storage: "target:t1" })).map((i) => i.key)).toEqual(["bb"]);
    expect(items.filter((item) => matches(item, { ...all, query: "singapore" })).map((i) => i.key)).toEqual(["bb"]);
    expect(items.filter((item) => matches(item, { ...all, query: "#laptop" })).map((i) => i.key)).toEqual(["a"]);
    expect(items.filter((item) => matches(item, { ...all, query: "ai tools" })).map((i) => i.key)).toEqual(["ccc"]);
    expect(items.filter((item) => matches(item, all))).toHaveLength(3);
  });

  it("count what each choice would show, given the others", () => {
    const tally = counts(items, { ...all, storage: "builtin" });
    expect(tally.categories.get("all")).toBe(1);
    expect(tally.categories.get("photo")).toBe(1);
    expect(tally.categories.get("video")).toBeUndefined();
    // The storage counts ignore the storage choice itself.
    expect(tally.storages.get("all")).toBe(3);
    expect(tally.storages.get("target:t1")).toBe(1);
  });

  it("show sizes in plain units", () => {
    expect(formatSize(7_900)).toBe("7.7 KB");
    expect(formatSize(541_000)).toBe("528 KB");
    expect(formatSize(3_145_728)).toBe("3.0 MB");
    expect(formatSize(null)).toBe("");
  });
});

describe("stock photos in the library", () => {
  it("are their own type", () => {
    expect(categoryOf({ kind: "image", tags: ["stock-photo", "stock:wikimedia:1", "wikimedia"] })).toBe("stock");
  });

  it("are labelled with what they show, their licence and photographer", async () => {
    const { STOCK_LIBRARY_SUBJECTS, stockPhotoMeta, stockIdTag } = await import("@/lib/media/stock-library-core");
    expect(STOCK_LIBRARY_SUBJECTS.length).toBeGreaterThanOrEqual(15);
    const subject = STOCK_LIBRARY_SUBJECTS.find((s) => s.slug === "singapore")!;
    const meta = stockPhotoMeta(subject, { id: "wikimedia:77", url: "https://thumb.wikimedia.org/x.jpg", source: "wikimedia", credit: "Photo by Jane Doe, public domain (via Wikimedia Commons)" });
    expect(meta.title).toBe("Singapore (stock photo)");
    expect(meta.description).toContain("Photo by Jane Doe");
    expect(meta.description).toContain("public domain or CC0");
    expect(meta.tags).toEqual(["stock-photo", stockIdTag("wikimedia:77"), "wikimedia", "singapore", "singapore"]);
  });
});

describe("a remembered filter", () => {
  const items = libraryItems([asset("a"), asset("b")], []);
  const key = items[0].storageKey;
  it("is reused while it still exists and shows something", () => {
    expect(restoreFilter({ category: items[0].category, storage: key }, items, [key])).toEqual({ category: items[0].category, storage: key });
  });
  it("falls back to everything when the type or storage no longer exists, or shows nothing", () => {
    expect(restoreFilter({ category: "photos-old" as LibraryFilter["category"], storage: key }, items, [key])).toEqual({ category: "all", storage: key });
    expect(restoreFilter({ category: "all", storage: "target:gone" }, items, [key])).toEqual({ category: "all", storage: "all" });
    expect(restoreFilter({ category: "video" as LibraryFilter["category"], storage: "all" }, items, [key])).toEqual({ category: "all", storage: "all" });
    expect(restoreFilter(null, items, [key])).toEqual({ category: "all", storage: "all" });
  });
});
