import type { Metadata } from "next";
import Link from "@/components/app-link";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { PostPreview } from "@/components/post-preview";
import { PostRowActions } from "@/components/post-row-actions";
import { InPlaceBulkBar } from "@/components/in-place-bulk-bar";
import { ListNavScope } from "@/components/detail-nav";
import { createClient } from "@/lib/supabase/server";
import { markedAt, splitRejected } from "@/lib/content/closed-core";
import { readCloseMarks } from "@/lib/content/closed";

export const metadata: Metadata = { title: "Rejected posts" };

type Row = {
  id: string;
  title: string;
  status: string;
  format: string;
  proposed_date: string | null;
  campaign_id: string | null;
  rejection_reason: string | null;
  quality_score: number | null;
  updated_at: string;
};

const shortDay = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric", timeZone: iso.length === 10 ? "UTC" : undefined }) : "";

// Posts → Rejected: every rejected post, to review. Close one when you are
// done with it: it leaves the calendar and the lists, and is kept here under
// Closed (nothing is deleted). Bring back sends one to approval again.
export default async function RejectedPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const tab = params.tab === "closed" ? "closed" : "review";
  // Sort: by posting date, soonest first (the default, to fix what goes out
  // first), or by when each was rejected, newest first.
  const sort = params.sort === "rejected" ? "rejected" : "date";
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";
  const [{ data, error }, { data: campaignRows }] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, title, status, format, proposed_date, campaign_id, rejection_reason, quality_score, updated_at")
      .eq("brand_id", brand.id)
      .eq("status", "rejected")
      .order("updated_at", { ascending: false })
      .limit(3000),
    supabase.from("campaigns").select("id, name").eq("brand_id", brand.id),
  ]);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];
  const marks = await readCloseMarks(supabase, rows.map((r) => r.id));
  const { toReview, closed } = splitRejected(rows, marks);
  // Newest first: by when each was rejected (or closed).
  const when = (r: Row) => markedAt(marks.get(r.id), r.updated_at) ?? "";
  const byNewest = (a: Row, b: Row) => when(b).localeCompare(when(a));
  // Soonest posting date first; posts without a date last (newest rejected first among them).
  const byDate = (a: Row, b: Row) => (a.proposed_date ?? "9999-12-31").localeCompare(b.proposed_date ?? "9999-12-31") || byNewest(a, b);
  const order = sort === "date" ? byDate : byNewest;
  toReview.sort(order);
  closed.sort(order);
  const today = new Date().toISOString().slice(0, 10);
  const list = tab === "closed" ? closed : toReview;
  const shown = slicePage(list, params.page);
  const campaignName = new Map(((campaignRows ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
  const from = `${tab === "closed" ? "rejected-closed" : "rejected"}${sort === "date" ? "-date" : ""}`;
  const query = (over: { tab?: string; sort?: string }) => {
    const sp = new URLSearchParams();
    const t = over.tab ?? tab;
    const o = over.sort ?? sort;
    if (t === "closed") sp.set("tab", "closed");
    if (o === "rejected") sp.set("sort", "rejected");
    const q = sp.toString();
    return `/content/rejected${q ? `?${q}` : ""}`;
  };

  const tabLink = (key: "review" | "closed", label: string, count: number) => (
    <Link
      href={query({ tab: key })}
      className={`min-h-9 px-3 leading-9 ${tab === key ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}
      aria-current={tab === key ? "page" : undefined}
    >
      {label} <span className="ml-1 text-xs opacity-80">{count}</span>
    </Link>
  );

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Rejected posts</h1>
        <Link href="/content" className="text-sm text-accent hover:underline">← Posts</Link>
      </div>
      <p className="hint mb-4 max-w-3xl">
        Every post that was rejected. Read each one and its reason, then <span className="font-medium text-text">Close</span> it when you are
        done with it: a closed post leaves the calendar and the lists, and is kept under Closed (nothing is deleted).{" "}
        <span className="font-medium text-text">Bring back</span> sends a post to your approval again; <span className="font-medium text-text">Fix with ChatGPT</span>{" "}
        gives you one prompt with its script, why it was rejected and the reviewers&apos; points, to paste ChatGPT&apos;s improved version back. Until you
        close them, rejected posts stay on the calendar, marked Rejected.
      </p>

      <div className="mb-4 flex max-w-full items-center overflow-x-auto whitespace-nowrap rounded-lg border border-border text-sm font-semibold" style={{ width: "fit-content" }}>
        {tabLink("review", "To review", toReview.length)}
        {tabLink("closed", "Closed", closed.length)}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Sort by</span>
        <div className="flex items-center overflow-hidden rounded-lg border border-border font-semibold">
          {(
            [
              ["date", "Posting date (soonest first)"],
              ["rejected", "Rejected (newest first)"],
            ] as const
          ).map(([key, label]) => (
            <Link key={key} href={query({ sort: key })} className={`min-h-9 px-3 leading-9 ${sort === key ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`} aria-current={sort === key ? "true" : undefined}>
              {label}
            </Link>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <p className="card text-sm">
          {tab === "closed"
            ? "No closed posts yet. Posts you close under To review are kept here."
            : closed.length > 0
              ? "Nothing to review: every rejected post is closed."
              : "No rejected posts."}
        </p>
      ) : (
        <ListNavScope name={tab === "closed" ? "Rejected · Closed" : "Rejected · To review"} items={list.map((r) => ({ href: `/content/${r.id}`, title: r.title }))}>
          <form>
            {isOwner && <InPlaceBulkBar actions={tab === "closed" ? ["review_again", "bring_back"] : ["close", "fix_chat", "bring_back"]} primary={tab === "closed" ? undefined : "close"} />}
            <ul className="space-y-2">
              {shown.rows.map((r) => {
                const mark = marks.get(r.id);
                return (
                  <li key={r.id} className="card flex flex-wrap items-center gap-3">
                    {isOwner && <input type="checkbox" name="ids" value={r.id} aria-label={`Select ${r.title}`} />}
                    <div className="min-w-0 flex-1">
                      <Link href={`/content/${r.id}?from=${from}`} className="font-semibold hover:underline">{r.title}</Link>
                      <p className="hint mt-1">
                        {r.proposed_date ? `For ${shortDay(r.proposed_date)}${r.proposed_date < today ? " (date passed)" : ""}` : "No date"} · {FORMAT_LABEL[r.format] ?? r.format}
                        {r.campaign_id && campaignName.has(r.campaign_id) ? ` · ${campaignName.get(r.campaign_id)}` : " · Single post"}
                        {r.quality_score !== null ? ` · ${r.quality_score}/100` : ""}
                        {tab === "closed"
                          ? mark?.closed ? ` · Closed ${shortDay(mark.at)}` : ""
                          : ` · Rejected ${shortDay(markedAt(mark, r.updated_at))}`}
                      </p>
                      <p className="mt-1.5 text-sm">
                        <span className="font-medium text-danger">Reason:</span> {r.rejection_reason?.trim() || <span className="hint">none given</span>}
                      </p>
                    </div>
                    {isOwner && (
                      <div className="flex flex-wrap items-center gap-2">
                        {tab === "review" && (
                          <Link href={`/content/batch?fix=${r.id}`} className="btn-secondary min-h-9 px-3" title="Copy one prompt with this post's script, why it was rejected and the reviewers' points; paste ChatGPT's improved version back">
                            Fix with ChatGPT
                          </Link>
                        )}
                        <PostRowActions id={r.id} from={from} close={tab === "review"} reviewAgain={tab === "closed"} bringBack />
                      </div>
                    )}
                    <PostPreview id={r.id} label="Read the script and watch the video" />
                  </li>
                );
              })}
            </ul>
            <Pager page={shown.page} path="/content/rejected" params={params} label="posts" />
          </form>
        </ListNavScope>
      )}
      <p className="hint mt-6 text-xs">
        Each rejection reason is kept as feedback, so future posts avoid the same problem; closing a post does not remove its feedback. A post
        rejected again after you brought it back comes up under To review afresh.
      </p>
    </div>
  );
}
