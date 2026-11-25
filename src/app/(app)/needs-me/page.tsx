import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { answerCommonQuestions, answerManyOwnerQuestions, answerOnePostQuestions, approveContent, deleteSelectedPosts, rejectSelectedPosts, scheduleSelected, writeManyWithoutDetails, writeWithoutDetails } from "@/app/content-actions";
import { acceptProposal, rejectProposal } from "@/app/campaign-proposal-actions";
import { BulkPostBar } from "@/components/bulk-post-bar";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { readNeedsMe, type NeedPost } from "@/lib/needs-me";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Needs me" };
// Accepting a suggestion plans and starts writing its posts after the page answers.
export const maxDuration = 300;

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "no date yet");

function Group({ title, count, hint, children, id }: { title: string; count: number; hint: string; children: ReactNode; id?: string }) {
  if (count === 0) return null;
  return (
    <section className="mb-8 scroll-mt-4" id={id}>
      <h2 className="text-lg font-semibold">
        {title} <span className="badge ml-1 border-warn text-warn">{count}</span>
      </h2>
      <p className="hint mb-3">{hint}</p>
      {children}
    </section>
  );
}

function PostLine({ post, children }: { post: NeedPost; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={`/content/${post.id}`} className="min-w-0 font-medium hover:underline">
        {post.title}
      </Link>
      <span className="hint">
        {day(post.date)} · {FORMAT_LABEL[post.format] ?? post.format}
        {post.score !== null ? ` · ${post.score}/100` : ""}
      </span>
      {children}
    </div>
  );
}

// Only what is waiting for you. Each item leaves this page as soon as it is
// dealt with: answered, approved, accepted, dismissed or fixed.
type Params = Record<string, string | string[] | undefined>;

export default async function NeedsMePage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const flash = { error: typeof params.error === "string" ? params.error : undefined, notice: typeof params.notice === "string" ? params.notice : undefined };
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const needs = await readNeedsMe(supabase, brand);
  // Long lists are shown a page at a time, each list with its own page.
  const answers = slicePage(needs.answer, params.aq, 10);
  const toSchedule = slicePage(needs.schedule, params.sp);
  const toApprove = slicePage(needs.approve, params.ap);
  const toEdit = slicePage(needs.edit, params.ep);

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Needs me</h1>
      <p className="hint mb-4">Only what is waiting for you. Each item leaves this page once it is done.</p>
      <Flash {...(flash as Awaited<FlashParams>)} />

      {needs.total === 0 && <p className="card text-sm">Nothing needs you right now. New items appear here by themselves, and the menu shows how many are waiting.</p>}

      <Group
        title="Answer once"
        id="once"
        count={needs.common.length}
        hint="These facts are asked by several posts in different words. Answer each once: it is saved once to your Personal knowledge and filled into every post that asked it. Leave any blank to skip it."
      >
        <form action={answerCommonQuestions} className="card space-y-4">
          <input type="hidden" name="groups" value={needs.common.length} />
          {needs.common.map((group, i) => (
            <div key={i}>
              <input type="hidden" name={`ci_${i}`} value={JSON.stringify(group.items)} />
              <input type="hidden" name={`cs_${i}`} value={group.suggestion} />
              <label className="label" htmlFor={`c_${i}`}>
                {group.question} <span className="hint font-normal">(asked by {new Set(group.items.map((it) => it.postId)).size} posts)</span>
              </label>
              <input type="hidden" name={`cq_${i}`} value={group.question} />
              <textarea className="input" id={`c_${i}`} name={`c_${i}`} rows={2} maxLength={2000} defaultValue={group.suggestion} />
              {group.suggestion && <p className="hint mt-1">Suggested. Edit it if it is not true for you.</p>}
            </div>
          ))}
          <button className="btn">Save these answers for every post</button>
        </form>
      </Group>

      <Group
        title="Answer questions"
        id="answer"
        count={needs.answer.length}
        hint="These posts are about your own life. Either confirm the suggested answers (filled in from your Personal knowledge and what is typical for an Indian IT professional in Singapore; change anything that is not true for you), or choose “Write without my details”: the post is then rewritten as an honest general post and never asks again. Confirmed answers are saved to your Personal knowledge, so future posts ask less. To stop these questions altogether: Settings → Questions about your life."
      >
        <form action={answerManyOwnerQuestions}>
          <BulkPostBar canReject={false} canDelete={false} confirm={{ label: "Confirm answers for selected", action: answerManyOwnerQuestions }} secondary={{ label: "Write selected without my details", action: writeManyWithoutDetails }} />
          <ul className="space-y-3">
            {answers.rows.map((post) => {
              const suggested = (post.questions.suggestions ?? []).filter(Boolean).length;
              return (
                <li key={post.id} className="card">
                  <div className="flex flex-wrap items-center gap-3">
                    <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                    <PostLine post={post} />
                  </div>
                  <details className="mt-2" open={suggested > 0}>
                    <summary className="cursor-pointer text-sm font-semibold text-accent">
                      {suggested > 0
                        ? `Review ${post.questions.questions.length} suggested answer${post.questions.questions.length === 1 ? "" : "s"}`
                        : `Answer ${post.questions.questions.length} short question${post.questions.questions.length === 1 ? "" : "s"} (suggestions are being drafted)`}
                    </summary>
                    {post.questions.note && <p className="mt-2 rounded-lg border border-border px-3 py-2 text-sm"><span className="font-medium">Please leave out:</span> {post.questions.note}.</p>}
                    <div className="mt-3 space-y-3">
                      {post.questions.questions.map((question, index) => (
                        <div key={index}>
                          <label className="label" htmlFor={`a_${post.id}_${index}`}>{question}</label>
                          <input type="hidden" name={`aq_${post.id}_${index}`} value={question} />
                          <textarea className="input" id={`a_${post.id}_${index}`} name={`a_${post.id}_${index}`} rows={2} maxLength={2000} defaultValue={post.questions.suggestions?.[index] ?? ""} />
                          {post.questions.suggestions?.[index] && <p className="hint mt-1">Suggested. Edit it if it is not true for you.</p>}
                        </div>
                      ))}
                      <button className="btn-secondary min-h-9 px-3" formAction={answerOnePostQuestions.bind(null, post.id)}>
                        Confirm this post&apos;s answers
                      </button>{" "}
                      <button className="btn-secondary min-h-9 px-3" formAction={writeWithoutDetails.bind(null, post.id)}>
                        Write it without my details
                      </button>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          <Pager page={answers.page} path="/needs-me" params={params} param="aq" hash="#answer" label="posts" />
        </form>
      </Group>

      <Group title="Ready to schedule" id="schedule" count={needs.schedule.length} hint="Approved, not published yet. Open each one to watch the finished video and slides, then schedule it: it goes out at the best free time on its date, or the next free posting time. Posts still being built can be ticked once they are ready.">
        <form action={scheduleSelected}>
          <BulkPostBar canReject={false} canDelete={false} confirm={{ label: "Schedule selected", action: scheduleSelected }} />
          <ul className="space-y-2">
            {toSchedule.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} disabled={!post.ready} aria-label={`Select ${post.title}`} />
                <PostLine post={post}>
                  <span className={post.ready ? "badge border-ok text-ok" : "badge"}>{post.output}</span>
                </PostLine>
                <Link href={`/content/${post.id}`} className="btn-secondary min-h-9 px-3">Watch and schedule</Link>
              </li>
            ))}
          </ul>
          <Pager page={toSchedule.page} path="/needs-me" params={params} param="sp" hash="#schedule" label="posts" />
        </form>
      </Group>

      <Group title="Approve posts" id="approve" count={needs.approve.length} hint="Written and reviewed; videos and slides are built as well. Approving locks the words only: the post then moves to Ready to schedule, where you watch the finished video and slides before it is scheduled.">
        <form action={approveContent}>
          <input type="hidden" name="back" value="/needs-me" />
          <BulkPostBar reject={rejectSelectedPosts} remove={deleteSelectedPosts} canReject />
          <ul className="mb-3 space-y-2">
            {toApprove.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                <PostLine post={post} />
                <Link href={`/content/${post.id}`} className="btn-secondary min-h-9 px-3">Review</Link>
              </li>
            ))}
          </ul>
          <Pager page={toApprove.page} path="/needs-me" params={params} param="ap" hash="#approve" label="posts" />
          <button className="btn">Approve selected</button>
        </form>
      </Group>

      <Group title="Fix and approve" id="edit" count={needs.edit.length} hint="Scored 70–84 after three rounds: close, but below the 85 needed. Open one, make the small change the review asks for, save, then approve.">
        <ul className="space-y-2">
          {toEdit.rows.map((post) => (
            <li key={post.id} className="card">
              <div className="flex flex-wrap items-center gap-3">
                <PostLine post={post} />
                <Link href={`/content/${post.id}`} className="btn-secondary min-h-9 px-3">Open</Link>
              </div>
              {post.summary && <p className="hint mt-1 line-clamp-2">{post.summary}</p>}
            </li>
          ))}
        </ul>
        <Pager page={toEdit.page} path="/needs-me" params={params} param="ep" hash="#edit" label="posts" />
      </Group>

      <Group title="Campaign suggestions" count={needs.suggestions.length} hint="Accepting one creates the campaign, plans its posts on dates and starts writing them.">
        <ul className="space-y-2">
          {needs.suggestions.map((s) => (
            <li key={s.id} className="card">
              <p className="font-medium">{s.name}</p>
              {s.objective && <p className="hint mt-1 line-clamp-2">{s.objective}</p>}
              <p className="hint mt-1">
                {s.posts ? `${s.posts} posts` : ""}
                {s.start ? ` · ${s.start} to ${s.end ?? "?"}` : ""}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <form action={acceptProposal}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="btn min-h-9 px-3">Accept and create campaign</button>
                </form>
                <form action={rejectProposal}>
                  <input type="hidden" name="id" value={s.id} />
                  <input type="hidden" name="back" value="/needs-me" />
                  <button className="btn-secondary min-h-9 px-3 text-danger">Dismiss</button>
                </form>
                <Link href="/campaigns" className="btn-secondary min-h-9 px-3">See the full brief</Link>
              </div>
            </li>
          ))}
        </ul>
      </Group>

      <Group title="Channels" count={needs.channels.length} hint="A post that a channel refused, or a connection that has ended or ends soon.">
        <ul className="space-y-2">
          {needs.channels.map((c) => (
            <li key={c.key} className="card flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{c.title}</p>
                <p className="hint mt-1">{c.detail}</p>
              </div>
              <Link href={c.href} className="btn-secondary min-h-9 px-3">Fix it</Link>
            </li>
          ))}
        </ul>
      </Group>

      <Group title="Personal facts to confirm" count={needs.knowledgeToConfirm > 0 ? 1 : 0} hint="Facts about you that were suggested but not yet confirmed. Only confirmed facts are ever used in posts.">
        <div className="card flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">{needs.knowledgeToConfirm} fact{needs.knowledgeToConfirm === 1 ? "" : "s"} waiting for you to confirm, edit or delete.</p>
          <Link href="/brain/knowledge" className="btn-secondary min-h-9 px-3">Review them</Link>
        </div>
      </Group>

      <Group title="Personal facts to refresh" count={needs.knowledgeToRefresh > 0 ? 1 : 0} hint="Facts that change with time (a price, a cost, a rule) recorded over a year ago. They are no longer used in posts, so nothing out of date is repeated. Update the ones that still matter.">
        <div className="card flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">{needs.knowledgeToRefresh} fact{needs.knowledgeToRefresh === 1 ? "" : "s"} over a year old.</p>
          <Link href="/brain/knowledge" className="btn-secondary min-h-9 px-3">Update them</Link>
        </div>
      </Group>

      <Group title="Brand Constitution" count={needs.constitution ? 1 : 0} hint="A new version of the rules every post is written by.">
        <div className="card flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">Version {needs.constitution?.version} is waiting for your approval.</p>
          <Link href="/brain" className="btn-secondary min-h-9 px-3">Review it</Link>
        </div>
      </Group>
    </div>
  );
}
