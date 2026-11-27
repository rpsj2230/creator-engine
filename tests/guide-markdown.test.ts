import { describe, expect, it } from "vitest";
import { parseMarkdown, slug } from "@/lib/guide/markdown";

describe("the Guide's Markdown reader", () => {
  it("reads headings, paragraphs, rules and code", () => {
    const blocks = parseMarkdown("# Title\n\nSome text\nthat goes on.\n\n---\n\n```bash\ngit push\n```\n");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Title", id: "title" },
      { kind: "paragraph", text: "Some text that goes on." },
      { kind: "rule" },
      { kind: "code", text: "git push" },
    ]);
  });

  it("reads tables", () => {
    const [t] = parseMarkdown("| Name | Value |\n| --- | --- |\n| `A` | one |\n| B | two |\n");
    expect(t).toEqual({ kind: "table", head: ["Name", "Value"], rows: [["`A`", "one"], ["B", "two"]] });
  });

  it("reads numbered lists with indented text, nested lists, code and checklists", () => {
    const md = [
      "1. First step",
      "   goes on here.",
      "2. Second step:",
      "   - a detail;",
      "   - another.",
      "",
      "   ```",
      "   sharma acme/app",
      "   ```",
      "3. Third",
      "",
      "- [ ] To do",
      "- [x] Done",
    ].join("\n");
    const blocks = parseMarkdown(md);
    expect(blocks[0]).toMatchObject({ kind: "list", ordered: true });
    const items = (blocks[0] as { items: { text: string; children: unknown[] }[] }).items;
    expect(items.map((i) => i.text)).toEqual(["First step goes on here.", "Second step:", "Third"]);
    expect(items[1].children).toEqual([
      { kind: "list", ordered: false, items: [{ text: "a detail;", checked: null, children: [] }, { text: "another.", checked: null, children: [] }] },
      { kind: "code", text: "sharma acme/app" },
    ]);
    expect(blocks[1]).toEqual({ kind: "list", ordered: false, items: [{ text: "To do", checked: false, children: [] }, { text: "Done", checked: true, children: [] }] });
  });

  it("makes heading ids", () => {
    expect(slug("Step 2 — Put the app in the client's GitHub (10 minutes)")).toBe("step-2-put-the-app-in-the-client-s-github-10-minutes");
  });
});
