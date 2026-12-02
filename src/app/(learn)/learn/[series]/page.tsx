import type { Metadata } from "next";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { courseSeries, learnPath, publishedEpisodes } from "@/lib/content/course-public";
import { episodeTitle } from "@/lib/content/series";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ series: string }> }): Promise<Metadata> {
  const series = courseSeries((await params).series);
  return series ? { title: { absolute: series.fullName ?? series.name }, description: series.promise } : {};
}

// The whole course on one page: the path from zero to agents, level by
// level, each episode linked once it is out.
export default async function CoursePage({ params }: { params: Promise<{ series: string }> }) {
  const series = courseSeries((await params).series);
  if (!series?.course) notFound();
  const out = adminConfigured() ? await publishedEpisodes(createAdminClient(), series).catch(() => new Map()) : new Map();
  // Nothing about the course is public before its first episode is out.
  if (out.size === 0) notFound();
  const levels = series.levels ?? [];
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-3xl font-bold">{series.fullName ?? series.name}</h1>
        <p className="mt-3 text-base">{series.promise}</p>
      </section>
      {out.get(0)?.videoUrl && (
        <a href={out.get(0).videoUrl} className="btn inline-flex" target="_blank" rel="noreferrer">
          Watch the course trailer
        </a>
      )}
      <section className="card">
        <h2 className="mb-2 text-lg font-semibold">How to take the course</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Watch the episodes in order: each one assumes only what the earlier ones taught.</li>
          <li>Do the hands-on step on the episode&apos;s page: the steps, the complete code and a notebook to download.</li>
          <li>Answer the three self-check questions before moving on.</li>
        </ol>
        <p className="mt-2 text-sm text-muted">Everything runs free in your browser with Google Colab and a free AI key. No paid service is needed.</p>
        <p className="mt-2 text-sm">
          <Link href={`${learnPath(series)}/glossary`} className="text-accent">
            Every term in the course, A to Z →
          </Link>
        </p>
      </section>
      {levels.map((level, li) => {
        const episodes = series.course!.map((e, i) => ({ e, n: i + 1 })).filter(({ e }) => e.level === li + 1);
        return (
          <section key={level.name} className="card">
            <h2 className="text-lg font-semibold">
              Level {li + 1}: {level.name}
            </h2>
            <p className="mb-3 text-sm text-muted">{level.goal}</p>
            <ol className="space-y-2">
              {episodes.map(({ e, n }) => {
                const done = out.get(n);
                return (
                  <li key={n} className="text-sm">
                    {done ? (
                      <Link href={learnPath(series, n)} className="font-medium text-accent">
                        {episodeTitle(series, n, e.topic)}
                      </Link>
                    ) : (
                      <span className="font-medium">{episodeTitle(series, n, e.topic)}</span>
                    )}
                    <span className="block text-muted">
                      {done ? "" : "Coming soon · "}By the end you can {e.outcome}.
                    </span>
                    {e.terms.length > 0 && <span className="block text-xs text-muted">Key terms: {e.terms.map((t) => t.term).join(", ")}</span>}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
