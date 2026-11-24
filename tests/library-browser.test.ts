import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/evergreen-actions", () => ({ draftFromLibrary: async () => {} }));
vi.mock("@/app/playbook-actions", () => ({ savePost: async () => null, togglePlaybookItem: async () => {}, resetPlaybookItem: async () => {} }));

import { LibraryBrowser, type LibraryRow } from "@/components/library-browser";
import { LIBRARY } from "@/lib/content/library";

const rows = (used: string[] = []): LibraryRow[] =>
  LIBRARY.map((p) => ({ key: p.key, title: p.title, category: p.category, format: p.format, language: p.language, hook: p.hook, script: p.script, caption: p.caption, hashtags: p.hashtags, used: used.includes(p.key) }));

describe("LibraryBrowser", () => {
  it("lists every built-in post with its full text", () => {
    const html = renderToStaticMarkup(createElement(LibraryBrowser, { posts: rows(), canUse: true }));
    expect(html).toContain(`Built-in library (${LIBRARY.length})`);
    expect(html).toContain(`Showing ${LIBRARY.length} of ${LIBRARY.length}.`);
    expect((html.match(/<details/g) ?? []).length).toBe(LIBRARY.length);
    // The words themselves are on the page, not just the titles.
    const sample = LIBRARY.find((p) => p.format === "short_video" && p.language === "English")!;
    expect(html).toContain(sample.caption.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").slice(0, 30));
    // Carousels are shown slide by slide.
    expect(html).toContain("<ol");
    expect((html.match(/>Use this post now<\/button>/g) ?? []).length).toBe(LIBRARY.length);
    // Without editing rights there is nothing to edit, switch off or add.
    expect(html).not.toContain(">Edit</button>");
    expect(html).not.toContain("Add your own post");
  });

  it("gives the owner edit, switch-off, restore and add controls when editing is available", () => {
    const posts = rows().slice(0, 3).map((p, i) => ({ ...p, origin: (["built_in", "edited", "custom"] as const)[i], enabled: i !== 0 }));
    const html = renderToStaticMarkup(createElement(LibraryBrowser, { posts, canUse: true, editable: true, returnTo: "evergreen" }));
    expect((html.match(/>Edit<\/button>/g) ?? []).length).toBe(3);
    expect(html).toContain("Add your own post");
    expect(html).toContain("Switched off");
    expect(html).toContain(">Switch on</button>");
    expect((html.match(/>Switch off<\/button>/g) ?? []).length).toBe(2);
    expect(html).toContain("Edited by you");
    expect(html).toContain("Restore the built-in version");
    expect(html).toContain(">Delete</button>");
    // A switched-off post cannot be used.
    expect((html.match(/>Use this post now<\/button>/g) ?? []).length).toBe(2);
    // The new-post form is on the page with its quality-check note.
    expect(html).toContain("Saving runs the automatic quality checks");
  });

  it("marks posts the brand already has and does not offer them again", () => {
    const first = LIBRARY[0].key;
    const html = renderToStaticMarkup(createElement(LibraryBrowser, { posts: rows([first]), canUse: true }));
    expect(html).toContain("Already in your content");
    expect((html.match(/>Use this post now<\/button>/g) ?? []).length).toBe(LIBRARY.length - 1);
  });

  it("is read-only for people who cannot use posts, and takes its own heading", () => {
    const html = renderToStaticMarkup(createElement(LibraryBrowser, { posts: rows().slice(0, 3), canUse: false, heading: "Example posts", anchor: "examples", intro: "Shown for reference." }));
    expect(html).toContain("Example posts (3)");
    expect(html).toContain("Shown for reference.");
    expect(html).toContain('id="examples"');
    expect(html).not.toContain("Use this post now");
  });
});
