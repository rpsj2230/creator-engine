import type { Metadata } from "next";
import Link from "@/components/app-link";
import { resetPlaybookItem, saveHook, saveStructure, togglePlaybookItem } from "@/app/playbook-actions";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { LibraryBrowser, type LibraryRow } from "@/components/library-browser";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { learn, type PastPost, type PastReview } from "@/lib/content/lessons";
import { CLICHES, LINT_PENALTY, LINT_RULES, PLACEHOLDERS, wordRange } from "@/lib/content/lint";
import { playbookView, type Origin } from "@/lib/content/playbook";
import { loadPlaybookRows } from "@/lib/content/playbook-load";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Writing playbook" };

// Everything the writing agents are handed besides the Constitution and the
// pillars: hook formulas, a structure per format, example posts, the automatic
// quality rules, and what this brand's own history has taught the system. It
// all ships with the app, so there is nothing the owner has to fill in — and
// the owner can change any of it here: edit, switch off, restore, or add.
export default async function PlaybookPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";

  // The same history the writer loads before each draft.
  const [{ data: approved }, { data: reviews }, { data: rejected }, rows, tableExists] = await Promise.all([
    supabase
      .from("content_items")
      .select("script, quality_score, approved_at")
      .eq("brand_id", brand.id)
      .in("status", ["approved", "published"])
      .neq("script", "")
      .order("approved_at", { ascending: false })
      .limit(12),
    supabase.from("content_reviews").select("reviewer, issues").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(80),
    supabase
      .from("content_items")
      .select("rejection_reason")
      .eq("brand_id", brand.id)
      .eq("status", "rejected")
      .not("rejection_reason", "is", null)
      .order("updated_at", { ascending: false })
      .limit(8),
    loadPlaybookRows(supabase, brand.id),
    tableReady(supabase, "playbook_items"),
  ]);
  const history = learn({
    approved: (approved ?? []) as PastPost[],
    reviews: (reviews ?? []) as PastReview[],
    rejections: (rejected ?? []).map((r) => r.rejection_reason as string | null),
  });
  const ownExamples = history.styleExamples.length > 0;

  const view = playbookView(rows);
  const editable = isOwner && tableExists;
  const examples: LibraryRow[] = view.posts.filter((p) => p.isExample).map((p) => ({ ...p, used: false }));
  const liveHooks = view.hooks.filter((h) => h.enabled).length;
  const liveExamples = examples.filter((p) => p.enabled !== false).length;

  const mustFix = LINT_RULES.filter((r) => r.severity === "block");
  const either = LINT_RULES.filter((r) => r.severity === "either");
  const improve = LINT_RULES.filter((r) => r.severity === "warn");

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: Writing playbook</h1>
      <BrainNav current="/brain/playbook" />
      <Flash {...flash} />
      <p className="hint mb-4">
        What every writing agent is given on each brief, on top of your Constitution and pillars. All of it ships with the
        app, so there is nothing you have to fill in. It is what lets a small AI model, or no model at all, still produce a
        post worth approving.{" "}
        {editable
          ? "You can edit any hook formula, structure or example, switch one off, restore the built-in version, or add your own. Changes apply to the next draft."
          : isOwner
            ? ""
            : "Only the brand owner can change it."}
      </p>
      {isOwner && !tableExists && (
        <p role="status" className="card mb-4 border-warn text-sm">
          To edit, switch off or add items, run migration <code>0024_playbook_and_post_music.sql</code> in Supabase. Until then
          everything below is used exactly as shown.
        </p>
      )}

      <nav className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="On this page">
        {[
          ["#learned", "What your brand has taught it"],
          ["#hooks", `Hook formulas (${view.hooks.length})`],
          ["#structures", "Structures"],
          ["#examples", `Example posts (${examples.length})`],
          ["#rules", `Quality rules (${LINT_RULES.length})`],
          ["#fallback", "When no AI is available"],
        ].map(([href, label]) => (
          <a key={href} href={href} className="badge">
            {label}
          </a>
        ))}
      </nav>

      <section id="learned" className="card mb-6 scroll-mt-4">
        <h2 className="font-semibold">What your brand has taught it</h2>
        <p className="hint mt-1">
          Worked out from your own approvals, reviews and rejections, with no AI involved, and added to every new brief.
        </p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="label">Style references in use</dt>
            <dd className="text-sm">
              {ownExamples
                ? `Your own ${history.styleExamples.length} best approved post${history.styleExamples.length === 1 ? "" : "s"} (they have replaced the example posts below).`
                : "The example posts below. Your own approved posts take over automatically once you have some."}
            </dd>
          </div>
          <div>
            <dt className="label">Lessons being applied</dt>
            <dd className="text-sm">
              {history.lessons.length === 0 ? (
                "None yet. Recurring review problems and your rejection reasons will appear here."
              ) : (
                <ul className="list-disc space-y-1 pl-5">
                  {history.lessons.map((lesson) => (
                    <li key={lesson}>{lesson}</li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section id="hooks" className="mb-6 scroll-mt-4">
        <h2 className="mb-1 font-semibold">Hook formulas ({view.hooks.length})</h2>
        <p className="hint mb-3">
          Proven shapes for a first line. Four are offered on each brief, rotated by topic, so openings stay varied. Write the
          changing parts in [square brackets].
        </p>
        {liveHooks === 0 && (
          <p role="status" className="card mb-2 border-warn text-sm">
            Every hook formula is switched off, so drafts are written without hook guidance.
          </p>
        )}
        <ul className="grid gap-2 sm:grid-cols-2">
          {view.hooks.map((h) => (
            <li key={h.key} className={`card ${h.enabled ? "" : "opacity-60"}`}>
              <p className="text-sm font-medium">{h.pattern}</p>
              {h.example && <p className="hint mt-1">Example: {h.example}</p>}
              <OriginBadges origin={h.origin} enabled={h.enabled} />
              {editable && (
                <div className="mt-2 border-t border-border pt-2">
                  <details>
                    <summary className="cursor-pointer text-sm font-medium text-accent">Edit</summary>
                    <form action={saveHook} className="mt-2 space-y-2">
                      <input type="hidden" name="key" value={h.key} />
                      <label className="label" htmlFor={`hook_p_${h.key}`}>Formula</label>
                      <input id={`hook_p_${h.key}`} name="pattern" className="input" defaultValue={h.pattern} maxLength={200} required />
                      <label className="label" htmlFor={`hook_e_${h.key}`}>Example</label>
                      <input id={`hook_e_${h.key}`} name="example" className="input" defaultValue={h.example} maxLength={200} />
                      <button className="btn-secondary">Save</button>
                    </form>
                  </details>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <form action={togglePlaybookItem}>
                      <input type="hidden" name="kind" value="hook" />
                      <input type="hidden" name="key" value={h.key} />
                      <input type="hidden" name="enabled" value={h.enabled ? "0" : "1"} />
                      <button className="text-sm font-medium text-muted">{h.enabled ? "Switch off" : "Switch on"}</button>
                    </form>
                    {h.origin !== "built_in" && (
                      <form action={resetPlaybookItem}>
                        <input type="hidden" name="kind" value="hook" />
                        <input type="hidden" name="key" value={h.key} />
                        <button className="text-sm font-medium text-danger">{h.origin === "custom" ? "Delete" : "Restore the built-in version"}</button>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        {editable && (
          <details className="card mt-2">
            <summary className="cursor-pointer text-sm font-medium text-accent">+ Add a hook formula</summary>
            <form action={saveHook} className="mt-3 space-y-2">
              <label className="label" htmlFor="hook_new_p">Formula</label>
              <input id="hook_new_p" name="pattern" className="input" maxLength={200} required placeholder="What [audience] gets wrong about [topic]." />
              <label className="label" htmlFor="hook_new_e">Example</label>
              <input id="hook_new_e" name="example" className="input" maxLength={200} placeholder="What new NRIs get wrong about sending money home." />
              <button className="btn-secondary">Add</button>
            </form>
          </details>
        )}
      </section>

      <section id="structures" className="mb-6 scroll-mt-4">
        <h2 className="mb-1 font-semibold">Structure for each format</h2>
        <p className="hint mb-3">The outline a draft must follow, and the length the quality check expects.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {view.structures.map((s) => {
            const [min, max] = wordRange(s.format);
            return (
              <div key={s.format} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{FORMAT_LABEL[s.format] ?? s.format}</h3>
                  <span className="badge">
                    {min}–{max} words
                  </span>
                </div>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  {s.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {s.origin === "edited" && <OriginBadges origin="edited" enabled />}
                {editable && (
                  <div className="mt-2 border-t border-border pt-2">
                    <details>
                      <summary className="cursor-pointer text-sm font-medium text-accent">Edit</summary>
                      <form action={saveStructure} className="mt-2 space-y-2">
                        <input type="hidden" name="format" value={s.format} />
                        <label className="label" htmlFor={`steps_${s.format}`}>Steps, one per line</label>
                        <textarea id={`steps_${s.format}`} name="steps" className="input min-h-36 text-sm" defaultValue={s.steps.join("\n")} required />
                        <button className="btn-secondary">Save</button>
                      </form>
                    </details>
                    {s.origin === "edited" && (
                      <form action={resetPlaybookItem} className="mt-2">
                        <input type="hidden" name="kind" value="structure" />
                        <input type="hidden" name="key" value={s.format} />
                        <button className="text-sm font-medium text-danger">Restore the built-in version</button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {liveExamples === 0 && (
        <p role="status" className="card border-warn text-sm">
          Every example post is switched off, so drafts are written without a style reference until you have approved posts of
          your own.
        </p>
      )}
      <LibraryBrowser
        posts={examples}
        canUse={false}
        editable={editable}
        returnTo="playbook"
        heading="Example posts"
        anchor="examples"
        addLabel="Add an example post"
        intro="Complete posts that show the quality, voice and structure to match. The two closest to a post's pillar, format and language go into its brief as style references (never to be copied), until your own approved posts replace them. Open any one to read it in full."
      />

      <section id="rules" className="mb-6 mt-8 scroll-mt-4">
        <h2 className="mb-1 font-semibold">Quality rules ({LINT_RULES.length})</h2>
        <p className="hint mb-3">
          Checked automatically on every draft, by rules rather than AI, before any AI reviewer sees it. A post starts at 100;
          each must-fix problem takes {LINT_PENALTY.block} points and blocks the post until it is fixed, and each improvement
          takes {LINT_PENALTY.warn}. A post scoring under 85 goes back for another round, and after three rounds waits under Fix and approve, where you can still approve it as it is. These rules are fixed: they are the floor that
          keeps quality from depending on the AI model.
        </p>
        <div className="grid gap-2 lg:grid-cols-3">
          <RuleGroup title="Must fix (blocks the post)" tone="border-danger text-danger" rules={mustFix} />
          <RuleGroup title="Blocks only when severe" tone="border-warn text-warn" rules={either} />
          <RuleGroup title="Improve (lowers the score)" tone="" rules={improve} />
        </div>
        <details className="card mt-2">
          <summary className="cursor-pointer text-sm font-medium">The {CLICHES.length} filler phrases that are never allowed</summary>
          <p className="mt-2 flex flex-wrap gap-1">
            {CLICHES.map((c) => (
              <span key={c} className="badge">
                {c}
              </span>
            ))}
          </p>
        </details>
        <details className="card mt-2">
          <summary className="cursor-pointer text-sm font-medium">Text that marks a post as unfinished</summary>
          <p className="mt-2 flex flex-wrap gap-1">
            {PLACEHOLDERS.map((c) => (
              <span key={c} className="badge">
                {c}
              </span>
            ))}
          </p>
        </details>
        <p className="hint mt-2">
          Fixed for you without asking: hashtags are cleaned (no spaces, no duplicate, no leading #, 12 at most) and stray
          spacing is tidied.
        </p>
      </section>

      <section id="fallback" className="card scroll-mt-4">
        <h2 className="font-semibold">When no AI model is available</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>A post from your own evergreen bank, written and reviewed by AI on an earlier day.</li>
          <li>Otherwise a post from the library of {view.posts.filter((p) => p.enabled).length} ready-made posts.</li>
          <li>For a carousel with nothing else to use, a reading list built from your collected research.</li>
        </ol>
        <p className="hint mt-2">
          Each one is labelled as written without AI, still needs your approval, and the topic it replaced goes back to your
          ideas.{" "}
          <Link href="/brain/evergreen#library" className="font-medium text-accent">
            Read and edit all the library posts in the Evergreen bank
          </Link>
          .
        </p>
      </section>
    </div>
  );
}

function OriginBadges({ origin, enabled }: { origin: Origin; enabled: boolean }) {
  if (origin === "built_in" && enabled) return null;
  return (
    <p className="mt-2 flex flex-wrap gap-1">
      {origin === "edited" && <span className="badge border-accent text-accent">Edited by you</span>}
      {origin === "custom" && <span className="badge border-accent text-accent">Yours</span>}
      {!enabled && <span className="badge border-warn text-warn">Switched off</span>}
    </p>
  );
}

function RuleGroup({ title, tone, rules }: { title: string; tone: string; rules: { rule: string; title: string; detail: string }[] }) {
  return (
    <div className="card">
      <h3 className={`badge ${tone}`}>{title}</h3>
      <ul className="mt-2 space-y-2">
        {rules.map((r) => (
          <li key={r.rule}>
            <p className="text-sm font-medium">{r.title}</p>
            <p className="hint">{r.detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
