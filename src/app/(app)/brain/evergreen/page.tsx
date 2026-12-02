import type { Metadata } from "next";
import Link from "@/components/app-link";
import { deleteEvergreen, writeEvergreenNow } from "@/app/evergreen-actions";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { LibraryBrowser, type LibraryRow } from "@/components/library-browser";
import { getActiveBrand } from "@/lib/brand";
import { TARGET_CAROUSELS, TARGET_VIDEOS } from "@/lib/content/evergreen";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { playbookView } from "@/lib/content/playbook";
import { loadPlaybookRows } from "@/lib/content/playbook-load";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Evergreen bank" };
// "Write one now" runs the full write-and-review loop, which can take minutes.
export const maxDuration = 300;

type Row = {
  id: string;
  pillar_id: string | null;
  format: string;
  language: string;
  title: string;
  hook: string;
  quality_score: number | null;
  used_content_id: string | null;
  used_at: string | null;
  created_at: string;
};

export default async function EvergreenPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";
  const ready = await tableReady(supabase, "evergreen_posts");

  const [{ data: rows }, { data: pillars }] = ready
    ? await Promise.all([
        supabase
          .from("evergreen_posts")
          .select("id, pillar_id, format, language, title, hook, quality_score, used_content_id, used_at, created_at")
          .eq("brand_id", brand.id)
          .order("created_at", { ascending: false })
          .limit(500),
        supabase.from("content_pillars").select("id, name").eq("brand_id", brand.id),
      ])
    : [{ data: [] as Row[] }, { data: [] as { id: string; name: string }[] }];

  const posts = (rows ?? []) as Row[];
  // Titles the brand already has, so library posts that were used are marked.
  const [{ data: titleRows }, playbookRows, playbookReady] = await Promise.all([
    supabase.from("content_items").select("title").eq("brand_id", brand.id).limit(2000),
    loadPlaybookRows(supabase, brand.id),
    tableReady(supabase, "playbook_items"),
  ]);
  const usedTitles = new Set((titleRows ?? []).map((t) => String(t.title).trim().toLowerCase()));
  // The library as this brand has it: built-in posts with the owner's edits,
  // switches and additions applied.
  const library: LibraryRow[] = playbookView(playbookRows).posts.map((p) => ({ ...p, used: usedTitles.has(p.title.trim().toLowerCase()) }));
  const live = library.filter((p) => p.enabled !== false);
  const pillarName = new Map((pillars ?? []).map((p) => [p.id, p.name]));
  const available = posts.filter((p) => p.used_content_id === null);
  const used = posts.filter((p) => p.used_content_id !== null);
  const builtIn = { english: live.filter((p) => p.language === "English").length, hindi: live.filter((p) => p.language === "Hindi").length };

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: Evergreen bank</h1>
      <BrainNav current="/brain/evergreen" />
      <Flash {...flash} />
      <p className="hint mb-4">
        Timeless posts kept in reserve for days when no AI model is available. While AI is working, new ones are written, put
        through the full quality review and saved here automatically (twice a week, up to {TARGET_VIDEOS} videos and{" "}
        {TARGET_CAROUSELS} carousel per pillar). When AI is unavailable and a slot is about to be empty, one of these is
        prepared for your approval instead.
      </p>

      {!ready ? (
        <p className="hint card">
          The evergreen bank is available once migration <code>0022_evergreen_bank</code> has been applied. Until then, the
          built-in library ({builtIn.english} English, {builtIn.hindi} Hindi posts) is used on its own.
        </p>
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <div className="card">
              <p className="text-2xl font-bold">{available.length}</p>
              <p className="hint">Ready in your bank</p>
            </div>
            <div className="card">
              <p className="text-2xl font-bold">{used.length}</p>
              <p className="hint">Already used</p>
            </div>
            <div className="card">
              <p className="text-2xl font-bold">{builtIn.english + builtIn.hindi}</p>
              <p className="hint">Ready-made library (last resort): {builtIn.english} English, {builtIn.hindi} Hindi</p>
              <a href="#library" className="mt-1 inline-block text-sm font-medium text-accent">See all {builtIn.english + builtIn.hindi} posts ↓</a>
            </div>
          </div>

          {isOwner && (
            <form action={writeEvergreenNow} className="card mb-6">
              <button className="btn-secondary">Write one more now</button>
              <p className="hint mt-2">
                Asks AI for a timeless topic in the pillar that has the fewest in reserve, writes and reviews it, and saves it
                only if it passes. It runs in the background for a few minutes, so you can leave this page; the bell tells you
                when it is added, or why it was not.
              </p>
            </form>
          )}

          <h2 className="mb-2 font-semibold">Ready to use ({available.length})</h2>
          {available.length === 0 ? (
            <p className="hint card mb-6">Nothing banked yet. The scheduled job adds posts whenever AI is available, or use the button above.</p>
          ) : (
            <ul className="mb-6 space-y-2">
              {available.map((p) => (
                <li key={p.id} className="card">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">{p.title}</p>
                      <p className="hint mt-0.5">{p.hook}</p>
                      <p className="mt-1 flex flex-wrap gap-1">
                        <span className="badge">{FORMAT_LABEL[p.format] ?? p.format}</span>
                        <span className="badge">{p.language}</span>
                        {p.pillar_id && pillarName.get(p.pillar_id) && <span className="badge">{pillarName.get(p.pillar_id)}</span>}
                        {p.quality_score !== null && <span className="badge">{p.quality_score}/100</span>}
                      </p>
                    </div>
                    {isOwner && (
                      <form action={deleteEvergreen}>
                        <input type="hidden" name="id" value={p.id} />
                        <button className="text-sm font-medium text-danger">Remove</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {used.length > 0 && (
            <>
              <h2 className="mb-2 font-semibold">Used ({used.length})</h2>
              <ul className="space-y-2">
                {used.map((p) => (
                  <li key={p.id} className="card flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{p.title}</span>
                    <Link href={`/content/${p.used_content_id}`} className="text-sm font-medium text-accent">
                      View post{p.used_at ? ` · ${new Date(p.used_at).toLocaleDateString("en-SG", { dateStyle: "medium" })}` : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <LibraryBrowser
        posts={library}
        canUse={isOwner}
        editable={isOwner && playbookReady}
        returnTo="evergreen"
        heading="Ready-made library"
        intro={`Complete, ready-to-publish posts. They are used automatically, as a last resort, when no AI model is available and your own bank has nothing for the slot. Open any post to read it in full${isOwner ? ", use it now" : ""}${isOwner && playbookReady ? ", edit it, switch it off, or add your own" : ""}.${isOwner && !playbookReady ? " To edit posts or add your own, run migration 0024_playbook_and_post_music.sql in Supabase." : ""}`}
      />
    </div>
  );
}
