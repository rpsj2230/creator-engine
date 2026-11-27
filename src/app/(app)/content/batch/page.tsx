import type { Metadata } from "next";
import Link from "next/link";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { InPlaceForm } from "@/components/in-place-form";
import { CopyPart } from "@/components/copy-part";
import { importBatchAnswers } from "@/app/batch-actions";

export const metadata: Metadata = { title: "Write with ChatGPT" };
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
  // Posts without a date (reserve posts waiting for a script) are listed unless turned off.
  const undated = params.undated !== "0";
  const size = Math.min(10, Math.max(1, Number(params.size) || 5));
  const knowledge = params.knowledge !== "0";
  // ?campaign=<id>: only that campaign's posts (from its page).
  const campaignId = params.campaign && /^[0-9a-f-]{36}$/i.test(params.campaign) ? params.campaign : null;
  // ?again=1 (with a campaign): also its posts that have a script but are
  // not approved yet, to get their scripts once more.
  // ?post=<id>: only that post (a single post, or one to rewrite with ChatGPT).
  const onlyPost = params.post && /^[0-9a-f-]{36}$/i.test(params.post) ? params.post : null;
  const again = (params.again === "1" && (Boolean(campaignId) || Boolean(onlyPost))) || (params.redo ?? "").length > 0;
  // ?fix=<id,id,…>: rejected posts to improve with their reason and the reviewers' points (from Rejected posts).
  const fixIds = (params.fix ?? "").split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 30);
  const fixing = fixIds.length > 0;
  // ?redo=<id,id,…>: posts written with ChatGPT before the newer rules, sent
  // again to be rewritten with them (from Posts → Written with ChatGPT).
  const redoIds = fixing ? [] : (params.redo ?? "").split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 30);
  const redoing = redoIds.length > 0;
  const { data: campaignRow } = campaignId ? await supabase.from("campaigns").select("id, name").eq("id", campaignId).eq("brand_id", brand.id).maybeSingle() : { data: null };
  const campaign = campaignRow as { id: string; name: string } | null;
  const { batchParts, claimedIds, postsToWrite, readWritingMode } = await import("@/lib/content/batch");
  const [mode, claimed, allPosts] = await Promise.all([
    readWritingMode(supabase, brand.id),
    claimedIds(supabase, brand.id),
    postsToWrite(supabase, brand, campaign || onlyPost || fixing || redoing ? { from: "2000-01-01", to: "2999-12-31", undated: true } : { from, to, undated }, fixing ? { fix: fixIds } : redoing ? { again: true, only: redoIds } : { again }),
  ]);
  let posts = onlyPost ? allPosts.filter((p) => p.id === onlyPost) : allPosts;
  if (campaign) {
    const { data: own } = await supabase.from("content_items").select("id").eq("campaign_id", campaign.id).limit(1000);
    const ids = new Set(((own ?? []) as { id: string }[]).map((r) => r.id));
    posts = allPosts.filter((p) => ids.has(p.id));
  }
  let error: string | null = null;
  let batch: Awaited<ReturnType<typeof batchParts>> = { guide: "", parts: [], today };
  try {
    batch = await batchParts(supabase, brand, posts, today, { size, knowledge });
  } catch (e) {
    error = e instanceof Error ? e.message : "The brief could not be prepared.";
  }
  const isOwner = brand.role === "owner";

  const steps = (
    <ol className="card mb-6 list-decimal space-y-1 pl-8 text-sm">
      <li>Press <span className="font-medium">Copy prompt</span> on a prompt below.</li>
      <li>Paste it into a new chat in ChatGPT (or Gemini, Claude, Copilot) and send it.</li>
      <li>Copy ChatGPT&apos;s whole reply, paste it in the box under that prompt, and press <span className="font-medium">Save the scripts</span>.</li>
      <li className="hint">
        The app checks each script; the post then waits for your approval in Needs me. After you approve, its video is made, with pictures found from
        the search phrases in the script.
      </li>
    </ol>
  );

  return (
    <div className="max-w-4xl">
      {campaign ? (
        <Link href={`/campaigns/${campaign.id}`} className="hint">← {campaign.name}</Link>
      ) : fixing ? (
        <Link href="/content/rejected" className="hint">← Rejected posts</Link>
      ) : redoing ? (
        <Link href="/content/chatgpt" className="hint">← Written with ChatGPT</Link>
      ) : (
        <Link href="/content" className="hint">← Posts</Link>
      )}
      <h1 className="mb-1 mt-2 text-2xl font-bold">{fixing ? "Fix rejected posts with ChatGPT" : redoing ? "Rewrite with the newer rules" : campaign ? (again ? "Get the scripts again" : "Get the scripts") : "Write with ChatGPT"}</h1>
      <p className="hint mb-4">
        {fixing
          ? `${posts.length} rejected post${posts.length === 1 ? "" : "s"}. Each prompt gives ChatGPT the post's current script, why it was rejected and the reviewers' points to fix. Paste its reply back: each post is checked again and waits for your approval (a date already past is cleared). Until then, the posts stay under Rejected.`
          : redoing
          ? `${posts.length} post${posts.length === 1 ? "" : "s"} written with ChatGPT before the newer rules. Each prompt gives ChatGPT the post's current script and asks for a new hook (the hook contest), cover words and a script that pays off within 10 seconds, keeping the facts. Paste its reply back: each post is checked again and waits for your approval, and its video is made again once you approve. The old words are kept as a version.`
          : campaign
          ? `${campaign.name} · ${posts.length} post${posts.length === 1 ? "" : "s"}${batch.parts.length > 0 ? ` in ${batch.parts.length} prompt${batch.parts.length === 1 ? "" : "s"} of up to ${size}` : ""}${again ? " · posts not approved yet: saving replaces each script (the old one is kept as a version)" : ""}`
          : "Get the scripts of your planned posts from a free chat app: copy a prompt, paste the reply back."}
      </p>
      {!campaign && !fixing && !redoing && isOwner && (
        <p className="mb-4 text-sm">
          <Link href="/content/chatgpt" className="text-accent hover:underline">Posts already written with ChatGPT →</Link>{" "}
          <span className="hint">rewrite those written before the newer hook, cover and script rules.</span>
        </p>
      )}
      {!campaign && !fixing && !redoing && mode.mode === "app" && (
        <p className="mb-4 rounded-lg border border-warn px-4 py-3 text-sm">
          The app&apos;s AI writes most posts as soon as they are planned, so few wait here.{" "}
          <Link href="/settings#writing" className="text-accent hover:underline">Change who writes in Settings</Link>.
        </p>
      )}
      {posts.length > 0 && steps}

      {!campaign && !fixing && !redoing && <form className="card mb-6 flex flex-wrap items-end gap-3" method="get">
        <div>
          <label className="label" htmlFor="from">From</label>
          <input className="input" type="date" id="from" name="from" defaultValue={from} />
        </div>
        <div>
          <label className="label" htmlFor="to">To</label>
          <input className="input" type="date" id="to" name="to" defaultValue={to} />
        </div>
        <div>
          <label className="label" htmlFor="size">Posts per prompt</label>
          <select className="input w-auto" id="size" name="size" defaultValue={String(size)}>
            {[3, 5, 8, 10].map((n) => (
              <option key={n} value={n}>{n}{n === 5 ? " (recommended)" : ""}</option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="hidden" name="undated" value="0" />
          <input type="checkbox" name="undated" value="1" defaultChecked={undated} /> Also posts without a date (reserve)
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="hidden" name="knowledge" value="0" />
          <input type="checkbox" name="knowledge" value="1" defaultChecked={knowledge} /> Include my Personal knowledge (sent to the chat app)
        </label>
        <button className="btn-secondary">Show</button>
      </form>}

      {error && <p className="mb-6 rounded-lg border border-danger px-4 py-3 text-sm text-danger">{error}</p>}

      <section className="mb-8">
        {!campaign && !fixing && !redoing && (
          <h2 className="mb-2 text-lg font-semibold">
            {posts.length} post{posts.length === 1 ? "" : "s"} without a script, {day(from)} to {day(to)}
            {batch.parts.length > 0 ? ` · ${batch.parts.length} prompt${batch.parts.length === 1 ? "" : "s"}` : ""}
          </h2>
        )}
        {posts.length === 0 ? (
          <div className="card space-y-2">
            <p className="hint">
              {fixing
                ? "None of these posts is rejected any more: each was fixed or brought back already."
                : redoing
                ? "These posts were rewritten already (or approved, published or rejected meanwhile). Back to Written with ChatGPT to choose others."
                : campaign
                ? again
                  ? "No post of this campaign is waiting for approval."
                  : "Every post of this campaign has its script. Approve them on the campaign's page or in Needs me."
                : "Nothing to write in these dates: every planned post already has its script. Plan more posts from Campaigns, or widen the dates."}
            </p>
            {campaign && <Link href={`/campaigns/${campaign.id}`} className="btn-secondary inline-flex min-h-9">Back to the campaign</Link>}
          </div>
        ) : (
          <ul className="space-y-4">
            {batch.parts.map((part, i) => {
              const kept = part.posts.every((p) => claimed.has(p.id));
              return (
                <li key={part.posts[0].id} className="card">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="min-w-0 flex-1 font-semibold">
                      Prompt {i + 1} of {batch.parts.length} · {part.posts.length} post{part.posts.length === 1 ? "" : "s"}
                      {kept && <span className="badge ml-2" title="Copied: these posts are kept for you for 3 days, so the app's AI does not write them meanwhile">Copied</span>}
                    </h3>
                    {isOwner && <CopyPart guide={batch.guide} body={part.body} ids={part.posts.map((p) => p.id)} label={`Prompt ${i + 1}`} />}
                  </div>
                  <ul className="mt-2 space-y-0.5 text-sm">
                    {part.posts.map((p) => (
                      <li key={p.id}>
                        <span className="hint">{day(p.date)} · {FORMAT_LABEL[p.format] ?? p.format} ·</span> {p.title}
                      </li>
                    ))}
                  </ul>
                  {isOwner && (
                    <InPlaceForm action={importBatchAnswers} className="mt-3 space-y-2 border-t border-border pt-3" submitLabel="Save the scripts" resetOnSuccess>
                      {again && <input type="hidden" name="again" value="1" />}
                      {fixing && <input type="hidden" name="fix" value="1" />}
                      <label className="label" htmlFor={`answers-${i}`}>ChatGPT&apos;s reply to prompt {i + 1}</label>
                      <textarea className="input font-mono text-xs" id={`answers-${i}`} name="answers" rows={4} placeholder='Paste the whole reply here. It starts with [{"id": "P-…"' required />
                    </InPlaceForm>
                  )}
                  <details className="mt-2">
                    <summary className="hint cursor-pointer">Show the prompt</summary>
                    <textarea className="input mt-2 font-mono text-xs" rows={10} readOnly defaultValue={`${batch.guide}\n\n${part.body}`} />
                  </details>
                </li>
              );
            })}
          </ul>
        )}
        {posts.length > 0 && (
          <p className="hint mt-3">
            Any box takes any reply: each script finds its post by its code (P-…). Once saved, those posts leave this list and the other prompts are
            numbered again.
          </p>
        )}
      </section>

      {campaign && (
        <p className="hint">
          {again ? (
            <Link href={`/content/batch?campaign=${campaign.id}`} className="text-accent hover:underline">Back to the posts without a script</Link>
          ) : (
            <>
              Already have scripts but want new ones (for posts not approved yet)?{" "}
              <Link href={`/content/batch?campaign=${campaign.id}&again=1`} className="text-accent hover:underline">Get the scripts again</Link>.
            </>
          )}
        </p>
      )}
      {!campaign && (
        <p className="hint">
          To plan new posts with ChatGPT, create a campaign and choose “You, with ChatGPT” (
          <Link href="/campaigns/new" className="text-accent hover:underline">Campaigns → New campaign</Link>).
          {mode.mode === "batch" && (
            <>
              {" "}
              {mode.worker ? "The GitHub worker writes, each night, English posts due within a week that are still unwritten. " : ""}
              {mode.appWithinDays > 0 ? `A post still unwritten ${mode.appWithinDays} day${mode.appWithinDays === 1 ? "" : "s"} before its date is written by the app's AI.` : "The app's AI never writes them."}{" "}
              <Link href="/settings#writing" className="text-accent hover:underline">Change this</Link>.
            </>
          )}
        </p>
      )}
    </div>
  );
}
