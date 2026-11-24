"use client";

import { useMemo, useState } from "react";
import { draftFromLibrary } from "@/app/evergreen-actions";
import { resetPlaybookItem, togglePlaybookItem } from "@/app/playbook-actions";
import { PlaybookPostEditor } from "@/components/playbook-post-editor";

export type LibraryRow = {
  key: string;
  title: string;
  category: "ai" | "nri" | "general";
  format: string;
  language: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string[];
  // The brand already has a post with this title, so it will not be picked again.
  used: boolean;
  // How the post came to be: as shipped, a built-in the owner changed, or the owner's own.
  origin?: "built_in" | "edited" | "custom";
  // Switched off posts are never used. Defaults to on.
  enabled?: boolean;
  isExample?: boolean;
};

const TOPIC: Record<LibraryRow["category"], string> = { ai: "AI & automation", nri: "NRI life", general: "General" };
const FORMAT: Record<string, string> = { short_video: "Short video", carousel: "Carousel", image: "Image", text: "Text post" };

// A list of ready-made posts, readable in full. The owner can filter it, open
// any post to read every word, turn one into a draft, and — where editing is
// available — change it, switch it off, restore it or add their own.
export function LibraryBrowser({
  posts,
  canUse,
  editable = false,
  returnTo = "evergreen",
  heading = "Built-in library",
  intro,
  anchor = "library",
  addLabel = "Add your own post",
}: {
  posts: LibraryRow[];
  canUse: boolean;
  // The owner may edit, switch off, restore, delete and add posts.
  editable?: boolean;
  // Which page the edit forms return to.
  returnTo?: "playbook" | "evergreen";
  heading?: string;
  // Replaces the default explanation under the heading.
  intro?: string;
  anchor?: string;
  addLabel?: string;
}) {
  const [language, setLanguage] = useState("all");
  const [format, setFormat] = useState("all");
  const [topic, setTopic] = useState("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return posts.filter(
      (p) =>
        (language === "all" || p.language === language) &&
        (format === "all" || p.format === format) &&
        (topic === "all" || p.category === topic) &&
        (q === "" || p.title.toLowerCase().includes(q) || p.hook.toLowerCase().includes(q) || p.script.toLowerCase().includes(q)),
    );
  }, [posts, language, format, topic, query]);

  return (
    <section className="mt-8 scroll-mt-4" id={anchor}>
      <h2 className="mb-1 font-semibold">{heading} ({posts.length})</h2>
      <p className="hint mb-3">
        {intro ??
          `Complete, ready-to-publish posts that ship with the app. They are used automatically, as a last resort, when no AI model is available and your own bank has nothing for the slot. Open any post to read it in full${canUse ? ", or turn it into a draft now." : "."}`}
      </p>

      {editable && (
        <details className="card mb-3">
          <summary className="cursor-pointer text-sm font-medium text-accent">+ {addLabel}</summary>
          <div className="mt-3 border-t border-border pt-3">
            <PlaybookPostEditor returnTo={returnTo} chooseExample />
          </div>
        </details>
      )}

      <div className="mb-3 grid gap-2 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor={`${anchor}_q`}>Search</label>
          <input id={`${anchor}_q`} className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Title or words" />
        </div>
        <div>
          <label className="label" htmlFor={`${anchor}_lang`}>Language</label>
          <select id={`${anchor}_lang`} className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="all">All languages</option>
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${anchor}_format`}>Format</label>
          <select id={`${anchor}_format`} className="input" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="all">All formats</option>
            <option value="short_video">Short video</option>
            <option value="carousel">Carousel</option>
            <option value="text">Text post</option>
            <option value="image">Image</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${anchor}_topic`}>Topic</label>
          <select id={`${anchor}_topic`} className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="all">All topics</option>
            <option value="ai">{TOPIC.ai}</option>
            <option value="nri">{TOPIC.nri}</option>
            <option value="general">{TOPIC.general}</option>
          </select>
        </div>
      </div>
      <p className="hint mb-2" aria-live="polite">
        Showing {shown.length} of {posts.length}.
      </p>

      {shown.length === 0 ? (
        <p className="hint card">No post matches these filters.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((p) => {
            const on = p.enabled !== false;
            const origin = p.origin ?? "built_in";
            return (
              <li key={p.key}>
                <details className={`card ${on ? "" : "opacity-60"}`}>
                  <summary className="cursor-pointer">
                    <span className="font-medium">{p.title}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      <span className="badge">{FORMAT[p.format] ?? p.format}</span>
                      <span className="badge">{p.language}</span>
                      <span className="badge">{TOPIC[p.category]}</span>
                      {origin === "edited" && <span className="badge border-accent text-accent">Edited by you</span>}
                      {origin === "custom" && <span className="badge border-accent text-accent">Yours</span>}
                      {!on && <span className="badge border-warn text-warn">Switched off</span>}
                      {p.used && <span className="badge border-accent text-accent">Already in your content</span>}
                    </span>
                  </summary>
                  <div className="mt-3 space-y-3 border-t border-border pt-3 text-sm">
                    {editing === p.key ? (
                      <>
                        <PlaybookPostEditor post={{ ...p, isExample: p.isExample !== false }} returnTo={returnTo} chooseExample={origin === "custom"} />
                        <button type="button" className="text-sm font-medium text-muted" onClick={() => setEditing(null)}>
                          Cancel editing
                        </button>
                      </>
                    ) : (
                      <>
                        <Field label="Hook">{p.hook}</Field>
                        {p.format === "carousel" ? (
                          <div>
                            <p className="label">Slides</p>
                            <ol className="list-decimal space-y-1 pl-5">
                              {p.script.split(/\n---\n/).map((slide, i) => (
                                <li key={i} className="whitespace-pre-line">{slide.trim()}</li>
                              ))}
                            </ol>
                          </div>
                        ) : (
                          <Field label="Script">{p.script}</Field>
                        )}
                        <Field label="Caption">{p.caption}</Field>
                        <Field label="Hashtags">{p.hashtags.map((h) => `#${h}`).join(" ")}</Field>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                          {canUse && on && !p.used && (
                            <form action={draftFromLibrary}>
                              <input type="hidden" name="key" value={p.key} />
                              <button className="btn-secondary">Use this post now</button>
                            </form>
                          )}
                          {editable && (
                            <>
                              <button type="button" className="text-sm font-medium text-accent" onClick={() => setEditing(p.key)}>
                                Edit
                              </button>
                              <form action={togglePlaybookItem}>
                                <input type="hidden" name="kind" value="post" />
                                <input type="hidden" name="key" value={p.key} />
                                <input type="hidden" name="enabled" value={on ? "0" : "1"} />
                                <input type="hidden" name="return_to" value={returnTo} />
                                <button className="text-sm font-medium text-muted">{on ? "Switch off" : "Switch on"}</button>
                              </form>
                              {origin !== "built_in" && (
                                <form action={resetPlaybookItem}>
                                  <input type="hidden" name="kind" value="post" />
                                  <input type="hidden" name="key" value={p.key} />
                                  <input type="hidden" name="return_to" value={returnTo} />
                                  <button className="text-sm font-medium text-danger">{origin === "custom" ? "Delete" : "Restore the built-in version"}</button>
                                </form>
                              )}
                            </>
                          )}
                        </div>
                        {canUse && on && !p.used && <p className="hint">“Use this post now” creates it in Content, awaiting your approval. You can edit it and set a date there.</p>}
                      </>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="label">{label}</p>
      <p className="whitespace-pre-line">{children}</p>
    </div>
  );
}
