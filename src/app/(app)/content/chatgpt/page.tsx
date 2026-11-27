import type { Metadata } from "next";
import Link from "next/link";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/content/labels";
import { PostPreview } from "@/components/post-preview";
import { InPlaceBulkBar } from "@/components/in-place-bulk-bar";
import { ListNavScope } from "@/components/detail-nav";
import { createClient } from "@/lib/supabase/server";
import { recentChatGptPosts } from "@/lib/content/chatgpt-written";
import { NEW_CHATGPT_RULES_SINCE, redoBlocked } from "@/lib/content/chatgpt-written-core";

export const metadata: Metadata = { title: "Written with ChatGPT" };

const DAYS = [7, 14, 30, 60, 90] as const;
const shortDay = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: iso.length === 10 ? "UTC" : "Asia/Singapore" }) : "";

// Posts → Written with ChatGPT: the posts whose words came from ChatGPT
// (copy and paste, no AI), newest first. Those written before the newer
// hook, cover and script rules can be ticked and sent to ChatGPT again, with
// their current script, to be rewritten with them.
export default async function ChatGptWrittenPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const days = DAYS.find((d) => String(d) === params.days) ?? 30;
  const show = params.show === "all" ? "all" : "before";
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";
  const all = await recentChatGptPosts(supabase, brand.id, days);
  const before = all.filter((p) => !p.newRules);
  const list = (show === "all" ? all : before).slice();
  // Soonest posting date first (what goes out first is fixed first); posts without a date last.
  list.sort((a, b) => (a.date ?? "9999-12-31").localeCompare(b.date ?? "9999-12-31") || b.writtenAt.localeCompare(a.writtenAt));
  const shown = slicePage(list, params.page);
  const today = new Date().toISOString().slice(0, 10);
  const count = (f: (p: (typeof all)[number]) => boolean) => before.filter(f).length;
  const canRedo = (p: (typeof all)[number]) => redoBlocked(p) === null;
  const query = (over: { days?: number; show?: string }) => {
    const sp = new URLSearchParams();
    const d = over.days ?? days;
    const s = over.show ?? show;
    if (d !== 30) sp.set("days", String(d));
    if (s === "all") sp.set("show", "all");
    const q = sp.toString();
    return `/content/chatgpt${q ? `?${q}` : ""}`;
  };
  const rulesDay = shortDay(NEW_CHATGPT_RULES_SINCE);

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Written with ChatGPT</h1>
        <Link href="/content/batch" className="text-sm text-accent hover:underline">← Write with ChatGPT</Link>
      </div>
      <p className="hint mb-4 max-w-3xl">
        Posts whose words came from ChatGPT (copy and paste, no AI). Since {rulesDay}, ChatGPT&apos;s prompts ask for a stronger hook (five tries, the
        best one kept), cover words for the thumbnail and a script that pays off within 10 seconds. Tick the posts written before that and press{" "}
        <span className="font-medium text-text">Rewrite selected with ChatGPT</span>: you get their prompts, with each post&apos;s current script, to
        paste into ChatGPT and paste the reply back. Approved ones go back to your approval (their schedule waits until you approve again), and each
        video is made again once approved. Published posts cannot be rewritten.
      </p>

      <div className="mb-4 grid max-w-3xl grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div className="card py-2"><p className="text-xl font-bold">{before.length}</p><p className="hint">before the newer rules</p></div>
        <div className="card py-2"><p className="text-xl font-bold">{count((p) => !p.published && (p.status === "approved" || p.scheduled))}</p><p className="hint">of them approved or scheduled</p></div>
        <div className="card py-2"><p className="text-xl font-bold">{count((p) => !p.published && p.status !== "approved" && !p.scheduled && p.status !== "rejected")}</p><p className="hint">of them awaiting approval</p></div>
        <div className="card py-2"><p className="text-xl font-bold">{count((p) => p.published)}</p><p className="hint">of them published already</p></div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <div className="flex items-center overflow-hidden rounded-lg border border-border font-semibold">
          {(
            [
              ["before", `Before the newer rules (${before.length})`],
              ["all", `All (${all.length})`],
            ] as const
          ).map(([key, label]) => (
            <Link key={key} href={query({ show: key })} className={`min-h-9 px-3 leading-9 ${show === key ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`} aria-current={show === key ? "true" : undefined}>
              {label}
            </Link>
          ))}
        </div>
        <span className="text-muted">Written in the last</span>
        <div className="flex items-center overflow-hidden rounded-lg border border-border font-semibold">
          {DAYS.map((d) => (
            <Link key={d} href={query({ days: d })} className={`min-h-9 px-3 leading-9 ${days === d ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`} aria-current={days === d ? "true" : undefined}>
              {d} days
            </Link>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <p className="card text-sm">
          {show === "before" && all.length > 0
            ? "Every post written with ChatGPT in these days already follows the newer rules."
            : "No post was written with ChatGPT in these days."}
        </p>
      ) : (
        <ListNavScope name="Written with ChatGPT" items={list.map((p) => ({ href: `/content/${p.id}`, title: p.title }))}>
          <form>
            {isOwner && <InPlaceBulkBar actions={["redo_chat"]} primary="redo_chat" />}
            <ul className="space-y-2">
              {shown.rows.map((p) => {
                const blocked = redoBlocked(p);
                return (
                  <li key={p.id} className="card flex flex-wrap items-center gap-3">
                    {isOwner && <input type="checkbox" name="ids" value={p.id} disabled={!canRedo(p)} aria-label={`Select ${p.title}`} title={blocked ? `Cannot be rewritten: ${blocked}` : undefined} />}
                    <div className="min-w-0 flex-1">
                      <Link href={`/content/${p.id}`} className="font-semibold hover:underline">{p.title}</Link>
                      <p className="hint mt-1">
                        {p.date ? `For ${shortDay(p.date)}${p.date < today && !p.published ? " (date passed)" : ""}` : "No date"} · {FORMAT_LABEL[p.format] ?? p.format} · Written {shortDay(p.writtenAt)}
                        {p.newRules ? " · with the newer rules" : ""}
                      </p>
                      {p.hook && (
                        <p className="mt-1.5 text-sm">
                          <span className="font-medium">Hook:</span> {p.hook}
                        </p>
                      )}
                      {blocked && <p className="hint mt-1">Cannot be rewritten: {blocked}.</p>}
                    </div>
                    <span className={`badge ${p.published ? STATUS_TONE.published : p.scheduled ? STATUS_TONE.approved : (STATUS_TONE[p.status] ?? "")}`}>
                      {p.published ? "Published" : p.scheduled ? "Scheduled" : (STATUS_LABEL[p.status] ?? p.status)}
                    </span>
                    <PostPreview id={p.id} label="Read the script and watch the video" />
                  </li>
                );
              })}
            </ul>
            <Pager page={shown.page} path="/content/chatgpt" params={params} label="posts" />
          </form>
        </ListNavScope>
      )}
      <p className="hint mt-6 text-xs">
        Up to 30 posts go in one round (in prompts of five). The old words of each post are kept as a version on its page. Rejected posts are fixed
        under <Link href="/content/rejected" className="text-accent hover:underline">Rejected posts</Link>.
      </p>
    </div>
  );
}
