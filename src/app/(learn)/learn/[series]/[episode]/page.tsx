import type { Metadata } from "next";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { CopyCode } from "@/components/copy-code";
import { episodePage, learnPath, publishedEpisodes } from "@/lib/content/course-public";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function load(params: Promise<{ series: string; episode: string }>) {
  const { series, episode } = await params;
  if (!adminConfigured()) return null;
  return episodePage(createAdminClient(), series, Number(episode)).catch(() => null);
}

export async function generateMetadata({ params }: { params: Promise<{ series: string; episode: string }> }): Promise<Metadata> {
  const page = await load(params);
  return page ? { title: { absolute: page.published.title }, description: page.lesson ? `By the end you can ${page.lesson.outcome}.` : page.series.promise } : {};
}

// One episode's build-along page: what you will be able to do, the steps,
// the complete code (copy it, or download a notebook for Google Colab) and
// three questions to check yourself.
export default async function EpisodePage({ params }: { params: Promise<{ series: string; episode: string }> }) {
  const page = await load(params);
  if (!page) notFound();
  const { series, episode, lesson, published, companion } = page;
  const level = lesson ? series.levels?.[lesson.level - 1] : undefined;
  const out = await publishedEpisodes(createAdminClient(), series).catch(() => new Map());
  const prev = out.get(episode - 1);
  const next = out.get(episode + 1);
  return (
    <div className="space-y-6">
      <nav className="text-sm">
        <Link href={learnPath(series)} className="text-accent">
          ← {series.fullName ?? series.name}
        </Link>
      </nav>
      <section>
        {level && (
          <p className="text-sm font-medium text-muted">
            Episode {episode} · Level {lesson!.level} of {series.levels?.length}: {level.name}
          </p>
        )}
        <h1 className="mt-1 text-2xl font-bold">{published.title}</h1>
        {lesson && <p className="mt-3 text-base">By the end you can {lesson.outcome}.</p>}
        {published.videoUrl && (
          <a href={published.videoUrl} className="btn mt-4 inline-flex" target="_blank" rel="noreferrer">
            Watch the episode on YouTube
          </a>
        )}
      </section>

      {lesson && lesson.terms.length > 0 && (
        <section className="card">
          <h2 className="mb-2 text-lg font-semibold">Key terms in this episode</h2>
          <dl className="space-y-2 text-sm">
            {lesson.terms.map((t) => (
              <div key={t.term}>
                <dt className="font-semibold">{t.term}</dt>
                <dd className="text-muted">{t.meaning}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm">
            <Link href={`${learnPath(series)}/glossary`} className="text-accent">
              Every term in the course, A to Z →
            </Link>
          </p>
        </section>
      )}

      {lesson && (
        <section className="card">
          <h2 className="mb-2 text-lg font-semibold">{lesson.practice.kind === "build" ? "Build along" : "Try it yourself"}</h2>
          <p className="text-sm">{lesson.practice.task}</p>
          {lesson.practice.kind === "build" && (
            <p className="mt-2 text-sm text-muted">You need a free Google account (for Google Colab) and, for the AI parts, a free AI key; the steps show how to get one. Nothing to install and nothing to pay.</p>
          )}
        </section>
      )}

      {companion ? (
        <>
          <section className="card">
            <h2 className="mb-2 text-lg font-semibold">Steps</h2>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {companion.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
          {companion.code && (
            <section className="card">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">The complete code</h2>
                <div className="flex flex-wrap gap-2">
                  <CopyCode code={companion.code} />
                  <a href={`${learnPath(series, episode)}/notebook`} className="btn-secondary min-h-9 px-3">
                    Download notebook
                  </a>
                </div>
              </div>
              {companion.needs.length > 0 && <p className="mb-2 text-sm text-muted">Installs: {companion.needs.join(", ")}</p>}
              <pre className="overflow-x-auto rounded-lg bg-[#1e1e2e] p-4 text-xs leading-relaxed text-[#cdd6f4]">
                <code>{companion.code}</code>
              </pre>
              <p className="mt-2 text-sm text-muted">To open the notebook: go to colab.research.google.com, choose File, then Upload notebook, and pick the downloaded file.</p>
            </section>
          )}
          <section className="card">
            <h2 className="mb-2 text-lg font-semibold">Check yourself</h2>
            <div className="space-y-2">
              {companion.questions.map((q, i) => (
                <details key={i} className="rounded-lg border border-border p-3 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {i + 1}. {q.q}
                  </summary>
                  <p className="mt-2">{q.a}</p>
                </details>
              ))}
            </div>
          </section>
        </>
      ) : (
        <section className="card text-sm text-muted">The steps and code for this episode are being prepared. Please check back soon.</section>
      )}

      <nav className="flex flex-wrap justify-between gap-3 text-sm">
        {prev ? (
          <Link href={learnPath(series, prev.episode)} className="text-accent">
            ← Episode {prev.episode}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={learnPath(series, next.episode)} className="text-accent">
            Episode {next.episode} →
          </Link>
        )}
      </nav>
    </div>
  );
}
