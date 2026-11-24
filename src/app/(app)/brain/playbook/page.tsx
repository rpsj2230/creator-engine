import type { Metadata } from "next";
import Link from "next/link";
import { BrainNav } from "@/components/brain-nav";
import { LibraryBrowser, type LibraryRow } from "@/components/library-browser";
import { getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { learn, type PastPost, type PastReview } from "@/lib/content/lessons";
import { LIBRARY } from "@/lib/content/library";
import { CLICHES, LINT_PENALTY, LINT_RULES, PLACEHOLDERS, wordRange } from "@/lib/content/lint";
import { EXEMPLARS, HOOK_FORMULAS, STRUCTURES } from "@/lib/content/templates";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Writing playbook" };

const FORMATS = ["short_video", "carousel", "text", "image"];

// Everything the writing agents are handed besides the Constitution and the
// pillars: hook formulas, a structure per format, example posts, the automatic
// quality rules, and what this brand's own history has taught the system. All
// of it ships with the app, so the owner has nothing to fill in; this page
// makes it visible.
export default async function PlaybookPage() {
  const brand = await getActiveBrand();
  const supabase = await createClient();

  // The same history the writer loads before each draft.
  const [{ data: approved }, { data: reviews }, { data: rejected }] = await Promise.all([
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
  ]);
  const history = learn({
    approved: (approved ?? []) as PastPost[],
    reviews: (reviews ?? []) as PastReview[],
    rejections: (rejected ?? []).map((r) => r.rejection_reason as string | null),
  });
  const ownExamples = history.styleExamples.length > 0;

  const examples: LibraryRow[] = EXEMPLARS.map((p) => ({
    key: p.key,
    title: p.title,
    category: p.category,
    format: p.format,
    language: p.language,
    hook: p.hook,
    script: p.script,
    caption: p.caption,
    hashtags: p.hashtags,
    used: false,
  }));
  const mustFix = LINT_RULES.filter((r) => r.severity === "block");
  const either = LINT_RULES.filter((r) => r.severity === "either");
  const improve = LINT_RULES.filter((r) => r.severity === "warn");

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: Writing playbook</h1>
      <BrainNav current="/brain/playbook" />
      <p className="hint mb-4">
        What every writing agent is given on each brief, on top of your Constitution and pillars. All of it ships with the
        app, so there is nothing for you to fill in. It is what lets a small AI model, or no model at all, still produce a
        post worth approving.
      </p>

      <nav className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="On this page">
        {[
          ["#learned", "What your brand has taught it"],
          ["#hooks", `Hook formulas (${HOOK_FORMULAS.length})`],
          ["#structures", "Structures"],
          ["#examples", `Example posts (${EXEMPLARS.length})`],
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
                ? `Your own ${history.styleExamples.length} best approved post${history.styleExamples.length === 1 ? "" : "s"} (they have replaced the built-in examples).`
                : "The built-in example posts below. Your own approved posts take over automatically once you have some."}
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
        <h2 className="mb-1 font-semibold">Hook formulas ({HOOK_FORMULAS.length})</h2>
        <p className="hint mb-3">Proven shapes for a first line. Four are offered on each brief, rotated by topic, so openings stay varied.</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {HOOK_FORMULAS.map((h) => (
            <li key={h.key} className="card">
              <p className="text-sm font-medium">{h.pattern}</p>
              <p className="hint mt-1">Example: {h.example}</p>
            </li>
          ))}
        </ul>
      </section>

      <section id="structures" className="mb-6 scroll-mt-4">
        <h2 className="mb-1 font-semibold">Structure for each format</h2>
        <p className="hint mb-3">The outline a draft must follow, and the length the quality check expects.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {FORMATS.map((format) => {
            const [min, max] = wordRange(format);
            return (
              <div key={format} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{FORMAT_LABEL[format] ?? format}</h3>
                  <span className="badge">
                    {min}–{max} words
                  </span>
                </div>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  {(STRUCTURES[format] ?? []).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            );
          })}
        </div>
      </section>

      <LibraryBrowser
        posts={examples}
        canUse={false}
        heading="Example posts"
        anchor="examples"
        intro="Complete posts that show the quality, voice and structure to match. The two closest to a post's pillar, format and language go into its brief as style references (never to be copied), until your own approved posts replace them. Open any one to read it in full."
      />

      <section id="rules" className="mb-6 mt-8 scroll-mt-4">
        <h2 className="mb-1 font-semibold">Quality rules ({LINT_RULES.length})</h2>
        <p className="hint mb-3">
          Checked automatically on every draft, by rules rather than AI, before any AI reviewer sees it. A post starts at 100;
          each must-fix problem takes {LINT_PENALTY.block} points and blocks the post until it is fixed, and each improvement
          takes {LINT_PENALTY.warn}. A post scoring under 85 cannot be approved.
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
          <li>Otherwise a post from the built-in library of {LIBRARY.length} ready-made posts.</li>
          <li>For a carousel with nothing else to use, a reading list built from your collected research.</li>
        </ol>
        <p className="hint mt-2">
          Each one is labelled as written without AI, still needs your approval, and the topic it replaced goes back to your
          ideas.{" "}
          <Link href="/brain/evergreen#library" className="font-medium text-accent">
            Read all {LIBRARY.length} library posts in the Evergreen bank
          </Link>
          .
        </p>
      </section>
    </div>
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
