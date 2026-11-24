"use client";

import { useActionState, useState } from "react";
import { savePost, type SavePostState } from "@/app/playbook-actions";

export type EditablePost = {
  key: string;
  title: string;
  category: "ai" | "nri" | "general";
  format: string;
  language: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string[];
  isExample: boolean;
};

const EMPTY: EditablePost = { key: "", title: "", category: "general", format: "short_video", language: "English", hook: "", script: "", caption: "", hashtags: [], isExample: true };

// The form for editing a library post or adding one of the owner's own. The
// fields are held in state, so if the quality check refuses the post the words
// that were typed are still there to fix.
export function PlaybookPostEditor({
  post,
  returnTo,
  chooseExample,
}: {
  // Leave out to add a new post.
  post?: EditablePost;
  returnTo: "playbook" | "evergreen";
  // Offer the "use as a style example" choice (only for the owner's own posts).
  chooseExample: boolean;
}) {
  const [v, setV] = useState<EditablePost>(post ?? EMPTY);
  const [tags, setTags] = useState((post?.hashtags ?? []).map((h) => `#${h}`).join(" "));
  const [state, action, pending] = useActionState<SavePostState, FormData>(savePost, null);
  const set = <K extends keyof EditablePost>(key: K, value: EditablePost[K]) => setV((p) => ({ ...p, [key]: value }));
  const id = (name: string) => `post_${v.key || "new"}_${name}`;
  const words = v.script.trim() ? v.script.trim().split(/\s+/).length : 0;

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="key" value={v.key} />
      <input type="hidden" name="return_to" value={returnTo} />
      {state?.error && (
        <p role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      <div>
        <label className="label" htmlFor={id("title")}>Title</label>
        <input id={id("title")} name="title" className="input" maxLength={200} required value={v.title} onChange={(e) => set("title", e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={id("category")}>Topic</label>
          <select id={id("category")} name="category" className="input" value={v.category} onChange={(e) => set("category", e.target.value as EditablePost["category"])}>
            <option value="ai">AI &amp; automation</option>
            <option value="nri">NRI life</option>
            <option value="general">General</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={id("format")}>Format</label>
          <select id={id("format")} name="format" className="input" value={v.format} onChange={(e) => set("format", e.target.value)}>
            <option value="short_video">Short video</option>
            <option value="carousel">Carousel</option>
            <option value="text">Text post</option>
            <option value="image">Image</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={id("language")}>Language</label>
          <select id={id("language")} name="language" className="input" value={v.language} onChange={(e) => set("language", e.target.value)}>
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor={id("hook")}>Hook (first line, about 15 words at most)</label>
        <input id={id("hook")} name="hook" className="input" maxLength={500} value={v.hook} onChange={(e) => set("hook", e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor={id("script")}>
          {v.format === "carousel" ? "Slides (separate slides with a line containing only ---)" : "Script"} · {words} words
        </label>
        <textarea id={id("script")} name="script" className="input min-h-48 font-mono text-sm" maxLength={6000} required value={v.script} onChange={(e) => set("script", e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor={id("caption")}>Caption</label>
        <textarea id={id("caption")} name="caption" className="input min-h-20" maxLength={2000} value={v.caption} onChange={(e) => set("caption", e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor={id("hashtags")}>Hashtags (3 to 10, separated by spaces)</label>
        <input id={id("hashtags")} name="hashtags" className="input" maxLength={600} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#ai #productivity #techtips" />
      </div>
      {chooseExample && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="example" className="mt-1" checked={v.isExample} onChange={(e) => set("isExample", e.target.checked)} />
          <span>Show this post to the writer as a style example (it is always available as a ready-made post too).</span>
        </label>
      )}
      <button className="btn" disabled={pending}>
        {pending ? "Checking and saving…" : post ? "Save changes" : "Add post"}
      </button>
      <p className="hint">Saving runs the automatic quality checks. A post with a must-fix problem is not saved, and you are told what to change.</p>
    </form>
  );
}
