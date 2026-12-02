"use client";

import Link from "@/components/app-link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { markCollabInvitesSent, reopenCollab, saveCollabLinks } from "@/app/collab-actions";
import { greetingName, groupInvites, inviteMessage, whatsappHref } from "@/lib/social/collab-invite-core";
import type { CollabTodo } from "@/lib/social/collab-todo";
import { showActionToast } from "./action-toast";

const FAILED = "That did not go through. Check your connection and try again.";

// The YouTube Collab checklist on Needs me. Per video: open it in Studio, add
// the collaborator, Save, copy the invite link and paste it here. Then one
// message with every invite (title, hook and link) is copied or opened in
// WhatsApp for each collaborator, and marked as sent.
export function CollabInvites({ items }: { items: CollabTodo[] }) {
  const router = useRouter();
  // Links saved on this page, shown at once (the server list follows on refresh).
  const [saved, setSaved] = useState<Record<string, string[]>>({});
  const [gone, setGone] = useState<Set<string>>(new Set());
  const shown = items.filter((i) => !gone.has(i.videoId)).map((i) => ({ ...i, links: saved[i.videoId] ?? i.links }));
  const groups = useMemo(() => groupInvites(shown), [shown]);

  const markSent = async (videoIds: string[]) => {
    let result;
    try {
      result = await markCollabInvitesSent(videoIds);
    } catch {
      result = { ok: false, message: FAILED };
    }
    showActionToast(result.ok, result.message);
    if (result.ok) {
      setGone((g) => new Set([...g, ...videoIds]));
      router.refresh();
    }
  };

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <SendPanel key={g.who} who={g.who} items={g.items} onSent={markSent} />
      ))}
      <ul className="space-y-2">
        {shown.map((c) => (
          <InviteRow key={c.videoId} item={c} onSaved={(links) => setSaved((s) => ({ ...s, [c.videoId]: links }))} onDone={() => markSent([c.videoId])} />
        ))}
      </ul>
    </div>
  );
}

function SendPanel({ who, items, onSent }: { who: string; items: { videoId: string; title: string; hook: string; who: string; links: string[] }[]; onSent: (ids: string[]) => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const message = inviteMessage(who, items);
  const name = greetingName(who);
  const n = items.length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      showActionToast(true, `Copied. Paste it in WhatsApp to ${name}, then press Mark as sent.`);
    } catch {
      showActionToast(false, "The browser did not allow copying. Open the message below and copy it by hand, or use Open in WhatsApp.");
    }
  };
  return (
    <section className="card border-accent">
      <p className="font-semibold">
        {n} invite{n === 1 ? "" : "s"} ready to send to {name}
      </p>
      <p className="hint mt-0.5 text-sm">One message with each video&apos;s title, hook and invite link. {name === "there" ? "They open" : `${name} opens`} each link signed in to their own channel and presses Accept.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn min-h-9 px-3" onClick={copy}>
          {copied ? "Copied ✓ Copy again" : "Copy message"}
        </button>
        <a href={whatsappHref(message)} target="_blank" rel="noopener noreferrer" className="btn-secondary min-h-9 px-3" onClick={() => setCopied(true)} title="Opens WhatsApp with the message filled in: choose the contact and send">
          Open in WhatsApp ↗
        </a>
        <button type="button" className={copied ? "btn min-h-9 px-3" : "btn-secondary min-h-9 px-3"} disabled={pending} onClick={() => startTransition(() => onSent(items.map((i) => i.videoId)))}>
          {pending ? "Working…" : `Mark ${n === 1 ? "it" : `all ${n}`} as sent`}
        </button>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-muted">See the message</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3 font-sans text-sm">{message}</pre>
      </details>
    </section>
  );
}

function InviteRow({ item, onSaved, onDone }: { item: CollabTodo; onSaved: (links: string[]) => void; onDone: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(item.links.length === 0);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<"save" | "done" | null>(null);
  const has = item.links.length > 0;

  const save = () => {
    setBusy("save");
    startTransition(async () => {
      let result;
      try {
        result = await saveCollabLinks(item.videoId, item.contentId, text);
      } catch {
        result = { ok: false, message: FAILED };
      }
      showActionToast(result.ok, result.message);
      setBusy(null);
      if (result.ok) {
        onSaved(result.links ?? []);
        setText("");
        setEditing((result.links ?? []).length === 0);
      }
    });
  };

  return (
    <li className="card space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <Link href={`/content/${item.contentId}`} className="font-medium hover:underline">{item.title}</Link>
          <p className="mt-0.5 text-sm">
            Add <span className="font-semibold">{item.who || "your collaborator"}</span> under Collaboration, press Save, wait for &ldquo;Edits saved&rdquo;, then copy the invite link.
          </p>
        </div>
        <a href={item.studioUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary min-h-9 px-3">1. Open in YouTube ↗</a>
      </div>
      {has && !editing ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge border-ok text-ok">Invite link saved ✓</span>
          <span className="min-w-0 max-w-full truncate text-muted" title={item.links.join("\n")}>{item.links.join(" · ")}</span>
          <button type="button" className="text-xs text-accent hover:underline" onClick={() => setEditing(true)}>Change</button>
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input h-9 min-w-56 flex-1 py-1"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (text.trim()) save();
              }
            }}
            placeholder="2. Paste the invite link from YouTube here"
            aria-label={`Invite link for ${item.title}`}
            inputMode="url"
          />
          <button type="button" className="btn min-h-9 px-3" disabled={pending || !text.trim()} onClick={save}>
            {busy === "save" && pending ? "Saving…" : "Save link"}
          </button>
          {has && (
            <button type="button" className="text-xs text-muted hover:underline" onClick={() => setEditing(false)}>Cancel</button>
          )}
        </div>
      )}
      <p className="text-xs">
        <button
          type="button"
          className="text-muted hover:underline"
          disabled={pending}
          title="Already sent, or accepted without a message: take it off this list"
          onClick={() => {
            setBusy("done");
            startTransition(() => onDone());
          }}
        >
          {busy === "done" && pending ? "Working…" : "Already done, take it off the list"}
        </button>
      </p>
    </li>
  );
}

// Settings → Collaborators: a video ticked off earlier goes back on the Needs
// me list, to paste and send its invite link.
export function ReopenCollabButton({ videoId }: { videoId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  if (done) return <Link href="/needs-me#collabs" className="badge border-ok text-ok">On Needs me ✓</Link>;
  return (
    <button
      type="button"
      className="text-xs font-medium text-accent hover:underline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          let result;
          try {
            result = await reopenCollab(videoId);
          } catch {
            result = { ok: false, message: FAILED };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) {
            setDone(true);
            router.refresh();
          }
        })
      }
    >
      {pending ? "Working…" : "Send an invite link for it"}
    </button>
  );
}
