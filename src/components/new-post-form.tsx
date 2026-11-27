"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Film } from "lucide-react";
import { createSinglePost } from "@/app/new-post-actions";
import { MediaUploader, type UploadedAsset } from "@/components/media-uploader";
import { showActionToast } from "@/components/action-toast";

type Campaign = { id: string; name: string };
type Media = { id: string; title: string; kind: string };
type Writer = "ai" | "chat" | "self";
type When = "next" | "today" | "date" | "none";

const choice = "flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10";

// "New post": one post on its own, with references for the writer and the
// owner's own photos and clips for the video.
export function NewPostForm({ campaigns, media, today, defaults, isOwner }: { campaigns: Campaign[]; media: Media[]; today: string; defaults: { when: When; campaignId: string }; isOwner: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [writer, setWriter] = useState<Writer>("ai");
  const [when, setWhen] = useState<When>(defaults.when);
  const [refs, setRefs] = useState<(UploadedAsset & { inVideo: boolean })[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        for (const r of refs) data.append(r.inVideo ? "own" : "reference", r.id);
        for (const id of picked) data.append("own", id);
        startTransition(async () => {
          let result: { ok: boolean; message: string; href?: string };
          try {
            result = await createSinglePost(data);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok && result.href) router.push(result.href);
        });
      }}
    >
      <section className="card space-y-3">
        <label className="block text-sm font-medium">
          Topic or title
          <input name="title" required minLength={4} maxLength={200} className="input mt-1" placeholder="How I file Indian taxes from Singapore" />
        </label>
        <label className="block text-sm font-medium">
          What it should say <span className="hint font-normal">(optional)</span>
          <textarea name="notes" rows={4} maxLength={4000} className="input mt-1" placeholder="Your points, a story from your own life, facts or numbers to include, who it is for…" />
        </label>
        <fieldset>
          <legend className="text-sm font-medium">Format</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-3">
            {[
              ["short_video", "Short video", "Reel / Short, under a minute"],
              ["long_video", "Long video", "6–10 minutes, for YouTube"],
              ["carousel", "Carousel", "Slides, plus a video from them"],
            ].map(([value, label, about], i) => (
              <label key={value} className={choice}>
                <input type="radio" name="format" value={value} defaultChecked={i === 0} className="mt-1" />
                <span>
                  {label}
                  <span className="hint block text-xs">{about}</span>
                </span>
              </label>
            ))}
          </div>
          <label className="mt-2 flex items-start gap-2 text-sm">
            <input type="checkbox" name="extra_slides" className="mt-1" />
            <span>
              Also make carousel slides <span className="hint">(video posts)</span>
              <span className="hint block text-xs">Slides drawn from the script&apos;s main points, posted as a carousel on Instagram and Facebook next to the video.</span>
            </span>
          </label>
        </fieldset>
      </section>

      <section className="card space-y-3">
        <div>
          <h2 className="font-semibold">References for the writer <span className="hint text-sm font-normal">(optional)</span></h2>
          <p className="hint text-sm">
            Links and pictures that show what you have in mind: a video you liked, an article, a screenshot, an example post. The writer (the app&apos;s
            AI or ChatGPT) uses what they say and show; it does not copy them. Pictures are not shown in the video unless you tick it.
          </p>
        </div>
        <label className="block text-sm font-medium">
          Video or web links
          <textarea name="links" rows={3} maxLength={3000} className="input mt-1" placeholder={"https://www.youtube.com/watch?v=…\nhttps://www.instagram.com/reel/…\nhttps://… (one per line)"} />
        </label>
        <MediaUploader
          title="Reference pictures"
          hint="Screenshots, photos or short clips. Each is described automatically, and the description is given to the writer."
          accept="image/*,video/*"
          tags={["reference"]}
          onUploaded={(asset) => setRefs((r) => [...r, { ...asset, inVideo: false }])}
        />
        {refs.length > 0 && (
          <ul className="space-y-1.5 text-sm">
            {refs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2">
                <span className="min-w-0 flex-1 truncate">
                  {r.title}
                  {r.description && <span className="hint block truncate text-xs">{r.description}</span>}
                </span>
                {(r.kind === "image" || r.kind === "video") && (
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={r.inVideo} onChange={(e) => setRefs((all) => all.map((x) => (x.id === r.id ? { ...x, inVideo: e.target.checked } : x)))} />
                    Also show it in the video
                  </label>
                )}
                <button type="button" className="text-xs text-danger hover:underline" onClick={() => setRefs((all) => all.filter((x) => x.id !== r.id))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Who writes it</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {(
            [
              ["ai", "The app's AI", "Written and checked now; you approve the script."],
              ["chat", "Me with ChatGPT", "You copy one prompt into ChatGPT and paste the answer back."],
              ["self", "I write it myself", isOwner ? "Your words; approved at once when the checks pass." : "Your words, checked by the rules."],
            ] as [Writer, string, string][]
          ).map(([value, label, about]) => (
            <label key={value} className={choice}>
              <input type="radio" name="writer" value={value} checked={writer === value} onChange={() => setWriter(value)} className="mt-1" />
              <span>
                {label}
                <span className="hint block text-xs">{about}</span>
              </span>
            </label>
          ))}
        </div>
        {writer === "self" && (
          <div className="space-y-2">
            <label className="block text-sm font-medium">
              Opening line (hook) <span className="hint font-normal">(optional; the first sentence is used otherwise)</span>
              <input name="hook" maxLength={300} className="input mt-1" />
            </label>
            <label className="block text-sm font-medium">
              Script (what the voice says)
              <textarea name="script" rows={8} maxLength={6000} required className="input mt-1" />
            </label>
            <label className="block text-sm font-medium">
              Caption <span className="hint font-normal">(optional)</span>
              <textarea name="caption" rows={3} maxLength={2200} className="input mt-1" />
            </label>
            <label className="block text-sm font-medium">
              Hashtags <span className="hint font-normal">(optional, separated by spaces)</span>
              <input name="hashtags" maxLength={400} className="input mt-1" placeholder="#NRI #Singapore" />
            </label>
          </div>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">When</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["next", "Next free posting time", "The first day with a free posting time."],
              ["today", "Today", "Made first, and goes out today as soon as it is ready."],
              ["date", "A day I choose", "If the day is full, a planned post moves to the next free day."],
              ["none", "No date", "It waits on the Reserve shelf for an empty posting time."],
            ] as [When, string, string][]
          ).map(([value, label, about]) => (
            <label key={value} className={choice}>
              <input type="radio" name="when" value={value} checked={when === value} onChange={() => setWhen(value)} className="mt-1" />
              <span>
                {label}
                <span className="hint block text-xs">{about}</span>
              </span>
            </label>
          ))}
        </div>
        {when === "date" && (
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">
              Day
              <input type="date" name="date" min={today} defaultValue={today} required className="input mt-1 w-auto" />
            </label>
            <label className="text-sm">
              Time <span className="hint">(optional)</span>
              <input type="time" name="time" className="input mt-1 w-auto" />
            </label>
          </div>
        )}
        <label className="block text-sm font-medium">
          Campaign
          <select name="campaign_id" defaultValue={defaults.campaignId} className="input mt-1">
            <option value="">None: a single post</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      {media.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-semibold">Your photos and clips for the video <span className="hint text-sm font-normal">(optional)</span></h2>
          <p className="hint text-sm">Ticked ones are used in the video first; the writer adds more from your library or stock where they fit.</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {media.map((m) => (
              <label key={m.id} className={`relative block cursor-pointer overflow-hidden rounded-lg border ${picked.has(m.id) ? "border-accent ring-2 ring-accent" : "border-border"}`} title={m.title}>
                <input type="checkbox" className="absolute left-1.5 top-1.5 z-10" checked={picked.has(m.id)} onChange={() => toggle(m.id)} aria-label={m.title} />
                {m.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/media/${m.id}`} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                ) : (
                  <span className="flex aspect-square w-full items-center justify-center bg-surface-2">
                    <Film className="h-6 w-6 text-muted" aria-hidden="true" />
                  </span>
                )}
                <span className="block truncate px-1.5 py-1 text-[11px]">{m.title}</span>
              </label>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={pending}>
          {pending ? "Creating…" : "Create post"}
        </button>
        <span className="hint text-sm">It then follows the usual steps: script → your approval → video → schedule.</span>
      </div>
    </form>
  );
}
