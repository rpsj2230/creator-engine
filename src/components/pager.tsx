import Link from "@/components/app-link";
import { pageHref, type Page } from "@/lib/paging";

// "Previous · Page 2 of 5 (87) · Next" under a long list. Shown only when
// there is more than one page. Each list on a page has its own parameter, so
// paging one list leaves the others where they are.
export function Pager({ page, path, params, param = "page", hash = "", label = "items" }: { page: Page; path: string; params: Record<string, string | string[] | undefined>; param?: string; hash?: string; label?: string }) {
  if (page.pages <= 1) return null;
  const link = (n: number) => pageHref(path, params, param, n, hash);
  return (
    <nav className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Pages">
      {page.page > 1 ? (
        <Link href={link(page.page - 1)} className="btn-secondary min-h-9 px-3" scroll={false}>
          ← Previous
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">← Previous</span>
      )}
      <span className="text-muted">
        Page {page.page} of {page.pages} · {page.total} {label}
      </span>
      {page.page < page.pages ? (
        <Link href={link(page.page + 1)} className="btn-secondary min-h-9 px-3" scroll={false}>
          Next →
        </Link>
      ) : (
        <span className="btn-secondary pointer-events-none min-h-9 px-3 opacity-40">Next →</span>
      )}
    </nav>
  );
}
