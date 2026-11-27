// Pure helpers for the $0 publishing path: a month schedule as CSV (to plan or
// bulk-schedule in each platform's native tools) and a per-post download kit.

export type ExportPost = {
  id: string;
  title: string;
  status: string;
  proposed_date: string | null;
  platforms: string[];
  caption: string;
  hashtags: string[];
  hasVideo: boolean;
};

// Escapes one CSV cell (quotes, commas, newlines).
export function csvCell(value: string): string {
  const s = value ?? "";
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// A schedule spreadsheet for a set of posts.
export function scheduleCsv(posts: ExportPost[], appUrl = ""): string {
  const base = appUrl.replace(/\/$/, "");
  const header = ["Date", "Title", "Status", "Platforms", "Caption", "Hashtags", "Video", "Link"];
  const rows = posts.map((p) => [
    p.proposed_date ?? "",
    p.title,
    p.status,
    p.platforms.join(" "),
    p.caption,
    hashtagsText(p.hashtags),
    p.hasVideo ? "ready" : "—",
    `${base}/content/${p.id}`,
  ]);
  return [header, ...rows].map((row) => row.map((cell) => csvCell(String(cell))).join(",")).join("\r\n");
}

// Hashtags as a ready-to-paste string, each prefixed with '#'.
export function hashtagsText(hashtags: string[]): string {
  return hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
}

// A filesystem-safe slug from a title, for kit filenames.
export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "post"
  );
}

// The post.json placed in a download kit.
export function kitManifest(post: ExportPost): string {
  return JSON.stringify(
    { title: post.title, status: post.status, date: post.proposed_date, platforms: post.platforms, hashtags: post.hashtags },
    null,
    2,
  );
}
