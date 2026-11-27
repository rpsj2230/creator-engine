import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { answerCommonQuestionsInPlace, approveContent, markCollabDone, setCollabReminders, fixSelectedWithAI, scheduleSelected, writeManyWithoutDetails } from "@/app/content-actions";
import { acceptProposal, rejectProposal } from "@/app/campaign-proposal-actions";
import { InPlaceBulkBar } from "@/components/in-place-bulk-bar";
import { InPlaceForm } from "@/components/in-place-form";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { readNeedsMe, type NeedPost } from "@/lib/needs-me";
import { PostPreview } from "@/components/post-preview";
import { KeepBothButton, PostNoteFields, PostRowActions, SkipTodoButton } from "@/components/post-row-actions";
import { CampaignDatesPanel } from "@/components/campaign-dates-panel";
import { ListNavScope } from "@/components/detail-nav";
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

const navItem = (post: { id: string; title: string }) => ({ href: `/content/${post.id}`, title: post.title });

function PostLine({ post, from, children }: { post: NeedPost; from?: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={`/content/${post.id}${from ? `?from=${from}` : ""}`} className="min-w-0 font-medium hover:underline">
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
  const { possibleRepeats } = await import("@/lib/content/repeats-server");
  const [needs, repeats] = await Promise.all([readNeedsMe(supabase, brand), possibleRepeats(supabase, brand.id).catch(() => [])]);
  // Long lists are shown a page at a time, each list with its own page.
  const answers = slicePage(needs.answer, params.aq);
  const factsPage = slicePage(needs.facts, params.fp, 15);
  const toSchedule = slicePage(needs.schedule, params.sp);
  const onShelf = slicePage(needs.reserve, params.rp);
  // Videos being made: for dated posts (then Ready to schedule) and for the shelf.
  const buildingUndated = needs.building.filter((p) => !p.date).length;
  const buildingDated = needs.building.length - buildingUndated;
  const toApprove = slicePage(needs.approve, params.ap);
  const toEdit = slicePage(needs.edit, params.ep);

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Needs me</h1>
      <p className="hint mb-4">Only what is waiting for you. Each item leaves this page once it is done.</p>
      <Flash {...(flash as Awaited<FlashParams>)} />

      {needs.coming.length > 0 && (
        <section className="card mb-6" id="coming">
          <h2 className="font-semibold">Coming days</h2>
          <ul className="mt-2 grid gap-2 sm:grid-cols-3">
            {needs.coming.map((d) => {
              const ok = d.slots === 0 || d.scheduled >= d.slots;
              return (
                <li key={d.date} className={`rounded-lg border px-3 py-2 text-sm ${ok ? "border-ok" : "border-warn"}`}>
                  <p className="font-medium">{day(d.date)}</p>
                  <p className="hint">
                    {d.slots === 0
                      ? "No posting times"
                      : `${d.scheduled} of ${d.slots} posting time${d.slots === 1 ? "" : "s"} scheduled${d.approved > 0 ? ` · ${d.approved} approved, not scheduled` : ""}${d.planned - d.scheduled - d.approved > 0 ? ` · ${d.planned - d.scheduled - d.approved} being written or waiting` : ""}`}
                  </p>
                </li>
              );
            })}
          </ul>
          <p className="hint mt-2">
            <Link href="/content/reserve" className="text-accent hover:underline">Reserve shelf</Link>: {needs.reserve.length} post{needs.reserve.length === 1 ? "" : "s"} ready
            {needs.shelf.approved > needs.reserve.length ? `, ${needs.shelf.approved - needs.reserve.length} with the video being made` : ""}
            {needs.shelf.waiting > 0 ? `, ${needs.shelf.waiting} waiting for your approval` : ""}. A posting time with no scheduled post is filled from it automatically
            (Settings → Never an empty posting time).
          </p>
        </section>
      )}
      {needs.total === 0 && <p className="card text-sm">Nothing needs you right now. New items appear here by themselves, and the menu shows how many are waiting.</p>}
      {needs.total > 0 && (
        <nav className="card mb-6 flex flex-wrap gap-x-4 gap-y-2 text-sm" aria-label="What is waiting">
          <span className="font-semibold">{needs.total} waiting:</span>
          {needs.scripts > 0 && <a href="#scripts" className="text-accent hover:underline">{needs.scripts} script{needs.scripts === 1 ? "" : "s"} to get from ChatGPT</a>}
          {needs.rewrites.length > 0 && <a href="#rewrites" className="text-accent hover:underline">{needs.rewrites.length} rewrite{needs.rewrites.length === 1 ? "" : "s"} to get from ChatGPT</a>}
          {needs.approve.length > 0 && <a href="#approve" className="text-accent hover:underline">{needs.approve.length} to approve</a>}
          {needs.schedule.length > 0 && <a href="#schedule" className="text-accent hover:underline">{needs.schedule.length} to schedule</a>}
          {needs.setup.length > 0 && <a href="#setup" className="text-accent hover:underline">{needs.setup.length} setup to-do{needs.setup.length === 1 ? "" : "s"}</a>}
          {needs.collabs.length > 0 && <a href="#collabs" className="text-accent hover:underline">{needs.collabs.length} video{needs.collabs.length === 1 ? "" : "s"}: add your collaborator on YouTube</a>}
          {needs.buildFailed.length > 0 && <a href="#build-failed" className="text-accent hover:underline">{needs.buildFailed.length} video{needs.buildFailed.length === 1 ? "" : "s"} could not be made</a>}
          {needs.edit.length > 0 && <a href="#edit" className="text-accent hover:underline">{needs.edit.length} to fix</a>}
          {needs.answer.length > 0 && <a href="#facts" className="text-accent hover:underline">{needs.facts.length} fact{needs.facts.length === 1 ? "" : "s"} for {needs.answer.length} post{needs.answer.length === 1 ? "" : "s"}</a>}
          {needs.suggestions.length > 0 && <span>{needs.suggestions.length} campaign suggestion{needs.suggestions.length === 1 ? "" : "s"}</span>}
          {needs.channels.length > 0 && <span>{needs.channels.length} channel issue{needs.channels.length === 1 ? "" : "s"}</span>}
          {needs.knowledgeToConfirm + needs.knowledgeToRefresh > 0 && <span>personal facts to check</span>}
          {needs.constitution && <span>Brand Constitution</span>}
        </nav>
      )}

      <Group title="Your to-do" id="setup" count={needs.setup.length} hint="Things only you can set up. Each one ticks itself off once it is done. Skip hides one you do not want to do now (it stays on the To-do page, where Show again brings it back). Full steps and the quality plan are on the To-do page.">
        <ul className="space-y-2">
          {needs.setup.map((t) => (
            <li key={t.id} className="card flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.title}</p>
                <p className="hint mt-0.5">{t.why}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/todo#${t.id}`} className="btn min-h-9 px-3">See the steps</Link>
                <SkipTodoButton id={t.id} />
              </div>
            </li>
          ))}
        </ul>
      </Group>

      <Group
        title="Facts your posts are missing"
        id="facts"
        count={needs.facts.length}
        hint="Each fact is asked once, however many posts need it. Suggested answers come from your Personal knowledge and what is typical for you: change anything that is not true, leave a box empty to skip it. Saved answers go to your Personal knowledge, so no post asks again, and every post that needed them is filled in and rewritten."
      >
        <InPlaceForm action={answerCommonQuestionsInPlace} className="card space-y-5" submitLabel="Save to Personal knowledge">
          <input type="hidden" name="groups" value={factsPage.rows.length} />
          {factsPage.rows.map((fact, i) => (
            <div key={fact.question}>
              <input type="hidden" name={`cq_${i}`} value={fact.question} />
              <input type="hidden" name={`ci_${i}`} value={JSON.stringify(fact.items)} />
              <input type="hidden" name={`cs_${i}`} value={fact.suggestion} />
              <input type="hidden" name={`cp_${i}`} value={JSON.stringify(fact.posts)} />
              <label className="label" htmlFor={`c_${i}`}>{fact.question}</label>
              <p className="hint mb-1">
                {fact.shared ? `Needed by ${fact.posts.length} posts: ` : "For: "}
                {fact.posts.slice(0, 3).join(" · ")}
                {fact.posts.length > 3 ? ` and ${fact.posts.length - 3} more` : ""}
              </p>
              <textarea className="input" id={`c_${i}`} name={`c_${i}`} rows={2} maxLength={2000} defaultValue={fact.suggestion} />
            </div>
          ))}
        </InPlaceForm>
        <Pager page={factsPage.page} path="/needs-me" params={params} param="fp" hash="#facts" label="facts" />
      </Group>

      <Group
        title="Posts waiting for these facts"
        id="answer"
        count={needs.answer.length}
        hint="Each one is finished as soon as the facts it needs are saved above. If you would rather not give a post's details (for example a tool test you will not run), write it without them: it becomes an honest general post and never asks again."
      >
        <form action={writeManyWithoutDetails}>
          <InPlaceBulkBar actions={["general"]} primary="general" />
          <ul className="space-y-2">
            {answers.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                <PostLine post={post}>
                  <span className="badge">needs {post.questions.questions.length} fact{post.questions.questions.length === 1 ? "" : "s"}</span>
                </PostLine>
                <PostRowActions id={post.id} general />
              </li>
            ))}
          </ul>
          <Pager page={answers.page} path="/needs-me" params={params} param="aq" hash="#answer" label="posts" />
        </form>
      </Group>

      <Group title="Ready to schedule" id="schedule" count={needs.schedule.length} hint="Step 2 of 2. Approved, and the video (or slides) has been made from the approved script. Watch it, then schedule it: it goes out at the best free time on its date, or the next free posting time.">
        <ListNavScope name="Needs me · Ready to schedule" items={needs.schedule.map(navItem)}>
        <form action={scheduleSelected}>
          <input type="hidden" name="back" value="/needs-me" />
          <InPlaceBulkBar actions={["schedule"]} primary="schedule" />
          <ul className="space-y-2">
            {toSchedule.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                <PostLine post={post} from="nm-schedule">
                  <span className="badge border-ok text-ok">{post.output}</span>
                </PostLine>
                <PostRowActions id={post.id} from="nm-schedule" schedule amend reserve />
                <PostPreview id={post.id} label="Watch the video and read the script">
                  <PostNoteFields id={post.id} amend />
                </PostPreview>
              </li>
            ))}
          </ul>
          <Pager page={toSchedule.page} path="/needs-me" params={params} param="sp" hash="#schedule" label="posts" />
        </form>
        </ListNavScope>
      </Group>

      {needs.reserve.length > 0 && (
        <section className="mb-8 scroll-mt-4" id="reserve">
          <h2 className="text-lg font-semibold">
            Reserve shelf <span className="badge ml-1">{needs.reserve.length}</span>
          </h2>
          <p className="hint mb-3">
            Nothing to do. Approved posts with a finished video and no date: when a posting time is about to go empty, one of these is
            scheduled there by itself. Schedule one yourself if you want it out sooner. To add a post, press Keep in reserve on it (under
            Ready to schedule, or on the post&apos;s page). The whole shelf, with posts still on the way:{" "}
            <Link href="/content/reserve" className="text-accent hover:underline">Posts → Reserve shelf</Link>.
          </p>
          <ListNavScope name="Needs me · Reserve shelf" items={needs.reserve.map(navItem)}>
            <ul className="space-y-2">
              {onShelf.rows.map((post) => (
                <li key={post.id} className="card flex flex-wrap items-center gap-3">
                  <PostLine post={post} from="nm-reserve">
                    <span className="badge border-ok text-ok">{post.output}</span>
                  </PostLine>
                  <PostRowActions id={post.id} from="nm-reserve" schedule scheduleLabel="Schedule now" />
                  <PostPreview id={post.id} label="Watch the video and read the script" />
                </li>
              ))}
            </ul>
            <Pager page={onShelf.page} path="/needs-me" params={params} param="rp" hash="#reserve" label="posts" />
          </ListNavScope>
        </section>
      )}

      {needs.building.length > 0 && (
        <details className="card mb-8 text-sm" id="building">
          <summary className="cursor-pointer">
            <span className="font-semibold">
              Video being made: {needs.building.length} approved post{needs.building.length === 1 ? "" : "s"} in all
              {buildingDated > 0 && buildingUndated > 0 ? ` (${buildingDated} with a date, ${buildingUndated} for the reserve shelf)` : buildingUndated > 0 ? " (all for the reserve shelf)" : " (all with a date)"}
            </span>
            <span className="text-muted">
              {" "}— nothing to do. The video or slides are made by themselves (usually within 30 minutes). Then a post with a date moves to Ready to
              schedule, and one without a date joins the Reserve shelf (the shelf page counts only these).
            </span>
          </summary>
          <ul className="mt-3 space-y-1">
            {needs.building.map((post) => (
              <li key={post.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/content/${post.id}?from=nm-building`} className="hover:underline">{post.title}</Link>
                <span className="hint">{post.date ?? "no date: for the reserve shelf"}</span>
                <span className="badge">{post.output}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {needs.offDates.length > 0 && (
        <section className="mb-8 scroll-mt-4" id="campaign-dates">
          <h2 className="text-lg font-semibold">
            Campaign dates <span className="badge ml-1">{needs.offDates.length}</span>
          </h2>
          <p className="hint mb-3">Posts that do not fit their campaign&apos;s dates. Choose for each campaign; nothing moves until you do.</p>
          {needs.offDates.map((fit) => (
            <CampaignDatesPanel key={fit.campaign.id} fit={fit} link />
          ))}
        </section>
      )}

      <Group title="Video could not be made" id="build-failed" count={needs.buildFailed.length} hint="Approved, but the video or slides failed several times by themselves. Open the post to see why, and press “Generate voiceover” (or change the script) to try again.">
        <ul className="space-y-2">
          {needs.buildFailed.map((post) => (
            <li key={post.id} className="card flex flex-wrap items-center gap-3">
              <PostLine post={post}>
                <span className="badge border-warn text-warn">{post.reason}</span>
              </PostLine>
              <Link href={`/content/${post.id}`} className="btn-secondary min-h-9 px-3">Open and try again</Link>
            </li>
          ))}
        </ul>
      </Group>

      <Group
        title="Possible repeats"
        id="repeats"
        count={repeats.length}
        hint="Upcoming posts that look like the same post in other words: another upcoming post or one already published (from different campaigns, rewrites or ChatGPT). Reject the weaker one (the reason is saved so future topics avoid it), or press Keep both when they are different posts: that pair is not shown again. New topics that repeat a post word for word are already left out by themselves."
      >
        <ul className="space-y-3">
          {repeats.slice(0, 20).map(([a, b]) => (
            <li key={`${a.id}-${b.id}`} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-muted">These two look like the same post</span>
                <KeepBothButton a={a.id} b={b.id} />
              </div>
              {[a, b].map((post) => (
                <div key={post.id} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{post.title}</span>{" "}
                    <span className="text-muted">
                      · {post.proposed_date ?? "no date"} · {post.status === "approved" ? "approved" : post.status === "ready_for_approval" ? "waiting for approval" : post.status.replace(/_/g, " ")}
                    </span>
                  </span>
                  {post.status === "published" ? (
                    <span className="badge border-ok text-ok">Already published</span>
                  ) : (
                    <PostRowActions id={post.id} reject rejectNote={`Repeats another post: “${(post.id === a.id ? b : a).title.slice(0, 120)}”`} />
                  )}
                </div>
              ))}
            </li>
          ))}
        </ul>
      </Group>

      <Group
        title="Scripts to get from ChatGPT"
        id="scripts"
        count={needs.scripts}
        hint="Planned posts waiting for you to get their scripts from ChatGPT (copy a prompt, paste the reply back). Until then they are not written by the app's AI, except as the safety net close to their date (Settings → How posts are written)."
      >
        <div className="card flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">
            {needs.scripts} post{needs.scripts === 1 ? "" : "s"} need{needs.scripts === 1 ? "s" : ""} a script. Each prompt covers 5 posts.
          </p>
          <Link href="/content/batch" className="btn min-h-9 px-3">Get the scripts</Link>
        </div>
      </Group>

      <Group
        title="Rewrites to get from ChatGPT"
        id="rewrites"
        count={needs.rewrites.length}
        hint="Posts you sent back with a note. They are written with ChatGPT, so no AI rewrites them: open each one's prompt (your note is in it), copy it into ChatGPT and paste the reply back. The post then waits for your approval again."
      >
        <ul className="space-y-2">
          {needs.rewrites.map((p) => (
            <li key={p.id} className="card flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <Link href={`/content/${p.id}`} className="font-medium hover:underline">{p.title}</Link>
                {p.note && <p className="hint mt-0.5 text-sm">Your note: {p.note.slice(0, 200)}</p>}
              </div>
              <Link href={`/content/batch?post=${p.id}&again=1`} className="btn min-h-9 px-3">Open its prompt</Link>
            </li>
          ))}
        </ul>
      </Group>

      <Group title="Approve posts" id="approve" count={needs.approve.length} hint="Step 1 of 2. Written and reviewed: read the script and approve it. The video (or slides) is then made from it, usually within 30 minutes, and the post moves to Ready to schedule (step 2), where you watch it before it is scheduled. Posts approved under the old order may already show a video.">
        <ListNavScope name="Needs me · Approve posts" items={needs.approve.map(navItem)}>
        <form action={approveContent}>
          <input type="hidden" name="back" value="/needs-me" />
          <InPlaceBulkBar actions={["approve", "reject", "delete"]} primary="approve" />
          <ul className="mb-3 space-y-2">
            {toApprove.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                <PostLine post={post} from="nm-approve" />
                <PostRowActions id={post.id} from="nm-approve" approve rewrite reject />
                <PostPreview id={post.id} label="Read the script">
                  <PostNoteFields id={post.id} rewrite reject />
                </PostPreview>
              </li>
            ))}
          </ul>
          <Pager page={toApprove.page} path="/needs-me" params={params} param="ap" hash="#approve" label="posts" />
        </form>
        </ListNavScope>
      </Group>

      <Group title="Fix and approve" id="edit" count={needs.edit.length} hint="Scored 70–84 after three rounds: close, but below the 85 needed. Let the AI fix the review points (it comes back for approval), approve it as it is, or open it, correct the words and press Save and approve.">
        <ListNavScope name="Needs me · Fix and approve" items={needs.edit.map(navItem)}>
        <form action={fixSelectedWithAI}>
          <input type="hidden" name="back" value="/needs-me" />
          <InPlaceBulkBar actions={["rewrite", "approve_as_is", "reject"]} primary="rewrite" />
          <ul className="space-y-2">
            {toEdit.rows.map((post) => (
              <li key={post.id} className="card flex flex-wrap items-center gap-3">
                <input type="checkbox" name="ids" value={post.id} aria-label={`Select ${post.title}`} />
                <PostLine post={post} from="nm-edit" />
                <PostRowActions id={post.id} from="nm-edit" approve approveLabel="Approve as it is" rewrite rewriteLabel="Let AI fix" reject openLabel="Open and edit" />
                {post.summary && <p className="hint basis-full line-clamp-2">{post.summary}</p>}
                <PostPreview id={post.id} label="Read the script">
                  <PostNoteFields id={post.id} rewrite reject />
                </PostPreview>
              </li>
            ))}
          </ul>
          <Pager page={toEdit.page} path="/needs-me" params={params} param="ep" hash="#edit" label="posts" />
        </form>
        </ListNavScope>
      </Group>

      <Group
        title="Add your collaborator on YouTube"
        id="collabs"
        count={needs.collabs.length}
        hint="Optional. YouTube does not let apps add a Collab, so it takes two clicks per video: open it in YouTube, add the name shown under Collaborations and press Save there, then press the second button here. Their @handle is already in the description either way."
      >
        <form action={setCollabReminders.bind(null, false)} className="mb-3">
          <button className="text-sm font-medium text-accent hover:underline">Stop reminding me (keep only the @handle in the description)</button>
        </form>
        <ul className="space-y-2">
          {needs.collabs.map((c) => (
            <li key={c.videoId} className="card flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <Link href={`/content/${c.contentId}`} className="font-medium hover:underline">{c.title}</Link>
                <p className="mt-0.5 text-sm">
                  Add <span className="font-semibold">{c.who || "your collaborator"}</span> under Collaborations, then Save.
                </p>
              </div>
              <a href={c.studioUrl} target="_blank" rel="noopener noreferrer" className="btn min-h-9 px-3">1. Open in YouTube ↗</a>
              <form action={markCollabDone.bind(null, c.videoId)}>
                <button className="btn-secondary min-h-9 px-3">2. I&apos;ve added them</button>
              </form>
            </li>
          ))}
        </ul>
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

      <Group title="Channels" count={needs.channels.length} hint="A post that a channel refused, a connection that has ended or ends soon, or the TeraBox archive when it stops.">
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
