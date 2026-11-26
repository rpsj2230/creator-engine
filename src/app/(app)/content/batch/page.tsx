import type { Metadata } from "next";
import Link from "next/link";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { InPlaceForm } from "@/components/in-place-form";
import { CopyPart } from "@/components/copy-part";
import { createCampaignFromChat, importBatchAnswers } from "@/app/batch-actions";
import { PlanCopyButton } from "@/components/plan-copy";

export const metadata: Metadata = { title: "Writing batches" };
export const maxDuration = 120;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "no date");

// Write a week or a month of posts in any free chat app: copy each part,
// paste it into a chat, paste the answer back. The app checks the words and
// the posts go on as usual (approval, video, schedule).
export default async function BatchPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const today = iso(new Date());
  const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = valid(params.from) ?? today;
  const to = valid(params.to) ?? iso(new Date(Date.now() + 30 * 86_400_000));
  const undated = params.undated === "1";
  const size = Math.min(10, Math.max(1, Number(params.size) || 5));
  const knowledge = params.knowledge !== "0";
  const { batchParts, claimedIds, planningContext, postsToWrite, readWritingMode } = await import("@/lib/content/batch");
  const [mode, claimed, posts, planning] = await Promise.all([
    readWritingMode(supabase, brand.id),
    claimedIds(supabase, brand.id),
    postsToWrite(supabase, brand, { from, to, undated }),
    brand.role === "owner" ? planningContext(supabase, brand).catch(() => null) : Promise.resolve(null),
  ]);
  let error: string | null = null;
  let batch: Awaited<ReturnType<typeof batchParts>> = { guide: "", parts: [], today };
  try {
    batch = await batchParts(supabase, brand, posts, today, { size, knowledge });
  } catch (e) {
    error = e instanceof Error ? e.message : "The brief could not be prepared.";
  }
  const isOwner = brand.role === "owner";

  return (
    <div className="max-w-4xl">
      <Link href="/content" className="hint">← Posts</Link>
      <h1 className="mb-2 mt-2 text-2xl font-bold">Writing batches</h1>
      <p className="hint mb-4">
        Write a week or a whole month of posts in any free chat app (ChatGPT, Gemini, Claude or Copilot), with no AI cost in this app. Every
        post gets the same brief the app&apos;s own writer uses. The words come back here, are checked by the rules, and the posts go on as usual:
        you approve the script, the video is made, you schedule it.
      </p>
      {mode.mode === "app" && (
        <p className="mb-4 rounded-lg border border-warn px-4 py-3 text-sm">
          The app&apos;s AI writes each post as soon as it is planned, so few posts wait here. To write the month in batches, choose{" "}
          <Link href="/settings#writing" className="font-medium text-accent hover:underline">Settings → How posts are written → In writing batches</Link>.
        </p>
      )}

      <ol className="card mb-6 list-decimal space-y-1 pl-8 text-sm">
        <li>
          <span className="font-medium">Plan the posts</span>: posts already planned (from Campaigns or the monthly plan) appear in step 2 by
          themselves. To plan a new campaign without AI cost, use step 1 below.
        </li>
        <li>
          <span className="font-medium">Write them</span>: press Copy part 1, paste it into a new chat in any chat app, paste the whole answer back
          and press Import answers. Repeat for each part.
        </li>
        <li>The posts then wait under <Link href="/needs-me#approve" className="text-accent hover:underline">Needs me → Approve posts</Link>; the video, schedule and publishing go on as usual.</li>
      </ol>

      {planning && (
        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold">Step 1 (optional): plan a new campaign in a chat app</h2>
          <InPlaceForm action={createCampaignFromChat} className="card space-y-3" submitLabel="Create the campaign and its posts">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="plan_name">Campaign name</label>
                <input className="input" id="plan_name" name="name" placeholder="December: money and family abroad" required minLength={2} maxLength={120} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="label" htmlFor="plan_from">From</label>
                  <input className="input" type="date" id="plan_from" name="from" defaultValue={iso(new Date(Date.now() + 86_400_000))} required />
                </div>
                <div>
                  <label className="label" htmlFor="plan_to">To</label>
                  <input className="input" type="date" id="plan_to" name="to" defaultValue={iso(new Date(Date.now() + 30 * 86_400_000))} required />
                </div>
                <div>
                  <label className="label" htmlFor="plan_count">Posts</label>
                  <input className="input" type="number" id="plan_count" name="count" min={1} max={90} defaultValue={30} />
                </div>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="plan_brief">What it is about (optional)</label>
              <textarea className="input" id="plan_brief" name="brief" rows={2} maxLength={5000} placeholder="For example: practical money tips for Indians in Singapore in December: remittances, year-end bonuses, flights home, gifts." />
            </div>
            <PlanCopyButton context={planning.context} pillars={planning.pillars.map((p) => p.name)} recent={planning.recent} />
            <div>
              <label className="label" htmlFor="plan_ideas">Paste the chat app&apos;s answer (the list of post ideas)</label>
              <textarea className="input font-mono text-xs" id="plan_ideas" name="ideas" rows={6} placeholder='[{"title": "…", "angle": "…", "format": "short_video", "pillar": "…"}]' required />
            </div>
            <p className="hint">
              The campaign and its posts are created with dates on your calendar (at most your posting times a day, around your other posts).
              Ideas that repeat a post you already have are left out. The new posts then appear in step 2.
            </p>
          </InPlaceForm>
        </section>
      )}

      <h2 className="mb-2 text-lg font-semibold">Step 2: write the posts</h2>
      <form className="card mb-6 flex flex-wrap items-end gap-3" method="get">
        <div>
          <label className="label" htmlFor="from">From</label>
          <input className="input" type="date" id="from" name="from" defaultValue={from} />
        </div>
        <div>
          <label className="label" htmlFor="to">To</label>
          <input className="input" type="date" id="to" name="to" defaultValue={to} />
        </div>
        <div>
          <label className="label" htmlFor="size">Posts per part</label>
          <select className="input w-auto" id="size" name="size" defaultValue={String(size)}>
            {[3, 5, 8, 10].map((n) => (
              <option key={n} value={n}>{n}{n === 5 ? " (recommended)" : ""}</option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="undated" value="1" defaultChecked={undated} /> Also posts without a date
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="hidden" name="knowledge" value="0" />
          <input type="checkbox" name="knowledge" value="1" defaultChecked={knowledge} /> Include my Personal knowledge (sent to the chat app)
        </label>
        <button className="btn-secondary">Show</button>
      </form>

      {error && <p className="mb-6 rounded-lg border border-danger px-4 py-3 text-sm text-danger">{error}</p>}

      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">
          {posts.length} post{posts.length === 1 ? "" : "s"} without words, {day(from)} to {day(to)}
          {batch.parts.length > 0 ? ` · ${batch.parts.length} part${batch.parts.length === 1 ? "" : "s"}` : ""}
        </h2>
        {posts.length === 0 ? (
          <p className="card hint">Nothing to write in these dates: every planned post already has its words. Plan more posts from Campaigns, or widen the dates.</p>
        ) : (
          <ul className="space-y-3">
            {batch.parts.map((part, i) => {
              const kept = part.posts.every((p) => claimed.has(p.id));
              return (
                <li key={part.posts[0].id} className="card">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="min-w-0 flex-1 font-semibold">
                      Part {i + 1} of {batch.parts.length} · {part.posts.length} post{part.posts.length === 1 ? "" : "s"}
                      {kept && <span className="badge ml-2">Kept for you</span>}
                    </h3>
                    {isOwner && <CopyPart guide={batch.guide} body={part.body} ids={part.posts.map((p) => p.id)} label={`Part ${i + 1}`} />}
                  </div>
                  <ul className="mt-2 space-y-0.5 text-sm">
                    {part.posts.map((p) => (
                      <li key={p.id}>
                        <span className="hint">{day(p.date)} · {FORMAT_LABEL[p.format] ?? p.format} · {p.language} ·</span> {p.title}
                      </li>
                    ))}
                  </ul>
                  <details className="mt-2">
                    <summary className="hint cursor-pointer">Show the text of this part</summary>
                    <textarea className="input mt-2 font-mono text-xs" rows={10} readOnly defaultValue={`${batch.guide}\n\n${part.body}`} />
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isOwner && (
        <section className="mb-8" id="paste">
          <h2 className="mb-2 text-lg font-semibold">Paste the answers</h2>
          <InPlaceForm action={importBatchAnswers} className="card space-y-3" submitLabel="Import answers">
            <textarea className="input font-mono text-xs" name="answers" rows={10} placeholder='Paste the chat app&apos;s whole answer here: [{"id": "P-…", "hook": "…", "script": "…", …}]' required />
            <p className="hint">
              Each post is matched by its code (P-…), checked and tidied by the rules, and saved with a version you can compare. A post that
              was already written is left as it is.
            </p>
          </InPlaceForm>
        </section>
      )}
      {mode.mode === "batch" && (
        <p className="hint">
          {mode.worker ? "The GitHub worker writes, each night, English posts due within a week that are still unwritten. " : ""}
          {mode.appWithinDays > 0 ? `A post still unwritten ${mode.appWithinDays} day${mode.appWithinDays === 1 ? "" : "s"} before its date is written by the app's AI.` : "The app's AI never writes them."}{" "}
          <Link href="/settings#writing" className="text-accent hover:underline">Change this</Link>.
        </p>
      )}
    </div>
  );
}
