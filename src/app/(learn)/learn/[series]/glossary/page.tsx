import type { Metadata } from "next";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { courseSeries, learnPath, publishedEpisodes } from "@/lib/content/course-public";
import { courseGlossary } from "@/lib/content/series";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ series: string }> }): Promise<Metadata> {
  const series = courseSeries((await params).series);
  return series ? { title: { absolute: `AI terms explained simply · ${series.fullName ?? series.name}` }, description: "Every AI and AI-agent term in the course, explained in plain words, with the episode that teaches it." } : {};
}

// Every key term of the course, A to Z, in plain words, each with the
// episode that teaches it in detail.
export default async function GlossaryPage({ params }: { params: Promise<{ series: string }> }) {
  const series = courseSeries((await params).series);
  if (!series?.course) notFound();
  const out = adminConfigured() ? await publishedEpisodes(createAdminClient(), series).catch(() => new Map()) : new Map();
  // Nothing about the course is public before its first episode is out.
  if (out.size === 0) notFound();
  const terms = courseGlossary(series).sort((a, b) => a.term.localeCompare(b.term, "en", { sensitivity: "base" }));
  const letters = [...new Set(terms.map((t) => t.term[0].toUpperCase()))];
  return (
    <div className="space-y-6">
      <nav className="text-sm">
        <Link href={learnPath(series)} className="text-accent">
          ← {series.fullName ?? series.name}
        </Link>
      </nav>
      <section>
        <h1 className="text-2xl font-bold">AI terms explained simply</h1>
        <p className="mt-2 text-base">
          All {terms.length} terms taught in the course, in plain words. Each one is explained in detail, with examples, in the episode shown.
        </p>
        <p className="mt-3 flex flex-wrap gap-2 text-sm">
          {letters.map((l) => (
            <a key={l} href={`#${l}`} className="text-accent">
              {l}
            </a>
          ))}
        </p>
      </section>
      {letters.map((letter) => (
        <section key={letter} id={letter} className="card">
          <h2 className="mb-2 text-lg font-semibold">{letter}</h2>
          <dl className="space-y-3 text-sm">
            {terms
              .filter((t) => t.term[0].toUpperCase() === letter)
              .map((t) => (
                <div key={t.term}>
                  <dt className="font-semibold">{t.term}</dt>
                  <dd>{t.meaning}</dd>
                  <dd className="text-xs text-muted">
                    {out.has(t.episode) ? (
                      <Link href={learnPath(series, t.episode)} className="text-accent">
                        Explained in episode {t.episode}
                      </Link>
                    ) : (
                      `Explained in episode ${t.episode} (coming soon)`
                    )}
                  </dd>
                </div>
              ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
