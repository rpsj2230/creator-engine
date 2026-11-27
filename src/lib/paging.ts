// Splitting long lists into pages. Pure, so it is tested directly. A page is
// chosen with a search parameter (by default "page"), counted from 1; an
// unreadable or too-high page number falls back to a valid one.

export const PAGE_SIZE = 20;

export type Page = { page: number; pages: number; size: number; from: number; to: number; total: number };

export function readPageNumber(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = Number.parseInt(String(raw ?? "1"), 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

// Which rows of `total` the page shows: `from` and `to` are 0-based and
// inclusive, as Supabase's range() takes them.
export function pageOf(value: string | string[] | undefined, total: number, size = PAGE_SIZE): Page {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(readPageNumber(value), pages);
  const from = (page - 1) * size;
  return { page, pages, size, from, to: Math.max(from, Math.min(total, from + size) - 1), total };
}

// The rows of an already loaded list on this page.
export function slicePage<T>(rows: T[], value: string | string[] | undefined, size = PAGE_SIZE): { rows: T[]; page: Page } {
  const page = pageOf(value, rows.length, size);
  return { rows: rows.slice(page.from, page.from + size), page };
}

// The address of another page, keeping every other search parameter.
export function pageHref(path: string, params: Record<string, string | string[] | undefined>, key: string, page: number, hash = ""): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    // Messages from an earlier action are not carried to the next page.
    if (name === key || name === "notice" || name === "error" || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) query.append(name, v);
  }
  if (page > 1) query.set(key, String(page));
  const text = query.toString();
  return `${path}${text ? `?${text}` : ""}${hash}`;
}
