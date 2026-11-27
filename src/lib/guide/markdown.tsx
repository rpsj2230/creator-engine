import type { ReactNode } from "react";

// A small Markdown reader for the Guide's own documents (the owner's
// deployment guide): headings, paragraphs, lists (also nested and
// checklists), tables, code blocks and rules; inside a line, `code`, **bold**,
// *italic* and links. Everything becomes React elements, so nothing in the
// text can inject HTML.

type Block =
  | { kind: "heading"; level: number; text: string; id: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; text: string }
  | { kind: "rule" }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; items: ListItem[] };
type ListItem = { text: string; checked: boolean | null; children: Block[] };

export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

const LIST = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r/g, "").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```/.exec(line);
    if (fence) {
      const indent = line.indexOf("`");
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++].slice(indent));
      i++;
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2].trim(), id: slug(heading[2]) });
      i++;
      continue;
    }
    if (/^\s*-{3,}\s*$/.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    if (LIST.test(line)) {
      const start = i;
      const first = LIST.exec(line)!;
      const base = first[1].length;
      const ordered = /\d/.test(first[2]);
      const indent = (l: string) => l.length - l.trimStart().length;
      // An item of the same list: same indentation, same kind (numbered or not).
      const sameList = (l: string) => {
        const m = LIST.exec(l);
        return m !== null && m[1].length === base && /\d/.test(m[2]) === ordered;
      };
      i++;
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          const next = lines[i + 1] ?? "";
          if ((next.trim() && indent(next) > base) || sameList(next)) {
            i++;
            continue;
          }
          break;
        }
        if (sameList(l) || indent(l) > base) {
          i++;
          continue;
        }
        break;
      }
      blocks.push(parseList(lines.slice(start, i)));
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s|^\s*```|^\s*-{3,}\s*$/.test(lines[i]) && !LIST.test(lines[i]) && !/^\s*\|/.test(lines[i])) para.push(lines[i++].trim());
    blocks.push({ kind: "paragraph", text: para.join(" ") });
  }
  return blocks;
}

function parseList(lines: string[]): Block {
  const first = LIST.exec(lines[0])!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let current: { text: string[]; rest: string[] } | null = null;
  const close = () => {
    if (!current) return;
    let text = current.text.join(" ");
    let checked: boolean | null = null;
    const box = /^\[( |x|X)\]\s+/.exec(text);
    if (box) {
      checked = box[1] !== " ";
      text = text.slice(box[0].length);
    }
    // Lines indented under the item: more of its text, or blocks of its own (nested lists, code, tables).
    const rest = current.rest.map((l) => l.slice(Math.min(l.length - l.trimStart().length, base + 2)));
    items.push({ text, checked, children: rest.some((l) => l.trim()) ? parseMarkdown(rest.join("\n")) : [] });
    current = null;
  };
  for (const line of lines) {
    const m = LIST.exec(line);
    if (m && m[1].length <= base + 1) {
      close();
      current = { text: [m[3]], rest: [] };
    } else if (current) {
      if (current.rest.length === 0 && line.trim() && !LIST.test(line) && !/^\s*(```|\|)/.test(line)) current.text.push(line.trim());
      else current.rest.push(line);
    }
  }
  close();
  return { kind: "list", ordered, items };
}

// Inside a line: `code`, **bold**, *italic*, [text](address) and <address>.
export function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)|<(https?:\/\/[^>\s]+)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) out.push(<code key={k} className="rounded bg-surface-2 px-1 py-0.5 text-[0.9em]">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k} className="font-semibold">{inline(m[2], k)}</strong>);
    else if (m[3] !== undefined) out.push(<em key={k}>{inline(m[3], k)}</em>);
    else if (m[4] !== undefined) out.push(<Anchor key={k} href={m[5]}>{inline(m[4], k)}</Anchor>);
    else if (m[6] !== undefined) out.push(<Anchor key={k} href={m[6]}>{m[6].length > 70 ? `${m[6].slice(0, 67)}…` : m[6]}</Anchor>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Anchor({ href, children }: { href: string; children: ReactNode }) {
  const external = /^https?:\/\//.test(href);
  // Links to files of the repository are not pages of the app: shown as plain names.
  if (!external && !href.startsWith("#") && !href.startsWith("/")) return <span className="font-medium">{children}</span>;
  return (
    <a href={href} className="text-accent hover:underline" {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      {children}
    </a>
  );
}

export function Markdown({ source, headingOffset = 0 }: { source: string; headingOffset?: number }) {
  return <>{parseMarkdown(source).map((b, i) => renderBlock(b, `b${i}`, headingOffset))}</>;
}

function renderBlock(b: Block, key: string, offset: number): ReactNode {
  switch (b.kind) {
    case "heading": {
      const level = Math.min(6, b.level + offset);
      const cls = level <= 2 ? "mt-6 text-lg font-semibold" : level === 3 ? "mt-5 font-semibold" : "mt-4 text-sm font-semibold";
      const Tag = `h${level}` as "h2";
      return <Tag key={key} id={b.id} className={`scroll-mt-4 ${cls}`}>{inline(b.text, key)}</Tag>;
    }
    case "paragraph":
      return <p key={key} className="text-sm leading-relaxed">{inline(b.text, key)}</p>;
    case "code":
      return <pre key={key} className="overflow-x-auto rounded-lg bg-surface-2 p-3 text-xs"><code>{b.text}</code></pre>;
    case "rule":
      return <hr key={key} className="my-4 border-border" />;
    case "table":
      return (
        <div key={key} className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="border-b border-border">{b.head.map((h, j) => <th key={j} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">{inline(h, `${key}h${j}`)}</th>)}</tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r} className="border-b border-border align-top last:border-b-0">{row.map((c, j) => <td key={j} className="px-3 py-2">{inline(c, `${key}r${r}c${j}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag key={key} className={`space-y-1 pl-5 text-sm ${b.ordered ? "list-decimal" : "list-disc"}`}>
          {b.items.map((item, j) => (
            <li key={j} className={item.checked === null ? "" : "list-none -ml-5"}>
              {item.checked !== null && <span aria-hidden="true" className="mr-1.5">{item.checked ? "☑" : "☐"}</span>}
              {inline(item.text, `${key}i${j}`)}
              {item.children.length > 0 && <div className="mt-1 space-y-2">{item.children.map((c, k) => renderBlock(c, `${key}i${j}c${k}`, offset))}</div>}
            </li>
          ))}
        </Tag>
      );
    }
  }
}
