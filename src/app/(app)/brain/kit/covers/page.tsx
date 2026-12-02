import type { Metadata } from "next";
import Link from "@/components/app-link";
import { keepCovers, saveCovers, saveProfiles, writeProfiles } from "@/app/brand-kit-actions";
import { readAiTask } from "@/lib/ai-task";
import { isRunning } from "@/lib/ai-task-core";
import { AiTaskStatus } from "@/components/ai-task-status";
import { ProfileText } from "@/components/profile-text";
import { profilesFromKit, readProfiles } from "@/lib/brand-kit/profile-data";
import { PROFILE_FIELDS } from "@/lib/brand-kit/profiles";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { coverFacts, readKeptCovers } from "@/lib/brand-kit/cover-data";
import { COVER_LIMITS, COVER_STYLES, COVERS, coverStamp, coverStyle, keptCoversCurrent, type CoverKey } from "@/lib/brand-kit/covers";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Channel covers and profile texts" };
// Keeping the covers in the kit draws and stores about ten pictures, and the
// writer may take a while over the profile texts.
export const maxDuration = 300;

// The cover images for the brand's channels, a part of the Brand Kit. They are
// drawn from it: a banner for YouTube, a cover for Facebook, headers for X and
// LinkedIn, a profile picture, Instagram highlight covers and the small logo
// Google asks for. The owner picks a design and the words, every image
// follows, and the finished set is kept in the kit with the logo and colours.
export default async function CoversPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; style?: string }> }) {
  const params = await searchParams;
  const flash: Awaited<FlashParams> = { error: params.error, notice: params.notice };
  const brand = await getActiveBrand();
  const isOwner = brand.role === "owner";

  if (!adminConfigured()) {
    return (
      <div>
        <h1 className="mb-4 text-2xl font-bold">Brand Kit: Channel covers</h1>
        <BrainNav current="/brain/kit" />
        <p role="alert" className="card border-danger text-sm text-danger">The server is missing SUPABASE_SECRET_KEY, so the covers cannot be drawn yet.</p>
      </div>
    );
  }

  const admin = createAdminClient();
  const db = await createClient();
  const target = { id: brand.id, name: brand.name };
  const [facts, kept, storedProfiles, profileTask] = await Promise.all([coverFacts(db, admin, target), readKeptCovers(admin, brand.id), readProfiles(admin, brand.id), readAiTask(admin, brand.id, "profile_texts")]);
  const drafting = isRunning(profileTask, new Date());
  // The profile texts: the saved ones, or, until some are saved, a first set
  // assembled from the Brand Kit.
  const profiles = storedProfiles?.texts ?? (await profilesFromKit(db, admin, target));
  const profileChannels = [...new Set(PROFILE_FIELDS.map((field) => field.channel))];
  // A design can be tried before it is saved: "?style=bold".
  const style = params.style ? coverStyle(params.style) : facts.settings.style;
  // Changes when anything the covers are drawn from changes, so a browser never shows an old picture.
  const stamp = encodeURIComponent(coverStamp(style, facts.text, facts.colors, facts.logoAssetId).slice(0, 300));
  // Whether the set kept in the kit is the one the saved design and the kit would draw today.
  const savedStamp = coverStamp(facts.settings.style, facts.text, facts.colors, facts.logoAssetId);
  const upToDate = keptCoversCurrent(kept, savedStamp);
  const trying = style !== facts.settings.style;
  const src = (key: CoverKey, extra = "") => `/api/brand/cover/${key}?style=${style}${extra}&v=${stamp}`;
  const topics = facts.text.topics;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Kit: Channel covers and profile texts</h1>
      <BrainNav current="/brain/kit" />
      <p className="mb-4 text-sm">
        <Link href="/brain/kit" className="font-medium text-accent">
          ← Back to the Brand Kit
        </Link>
      </p>
      <Flash {...flash} />
      <p className="hint mb-6">
        Everything a channel asks for when you set up its profile, for {brand.name}: the cover images, drawn from your Brand Kit (your
        logo, colours, tagline and handle), and{" "}
        <a href="#profiles" className="font-medium text-accent">
          the texts
        </a>{" "}
        (description, bio, keywords) for YouTube, Instagram, Facebook, X and LinkedIn. Choose a design, adjust the words, keep the set
        in your Brand Kit, then download each image and copy each text to where it says.
      </p>

      <section className={`card mb-6 ${upToDate ? "" : "border-warn"}`}>
        <h2 className="mb-2 text-lg font-semibold">Kept in your Brand Kit</h2>
        {kept ? (
          <p className="text-sm">
            {upToDate
              ? `${Object.keys(kept.files).length} cover images are kept in your Brand Kit, up to date with it.`
              : `${Object.keys(kept.files).length} cover images are kept in your Brand Kit, but your Brand Kit, the words or the design have changed since. Keep them again to bring them up to date.`}{" "}
            They are in the Media library, marked as the kit&apos;s own, and the kit&apos;s “Cover / banner” is the YouTube banner.
          </p>
        ) : (
          <p className="text-sm">
            Not kept yet. Keeping them stores every cover in your Media library as part of the Brand Kit, and makes the YouTube banner the
            kit&apos;s “Cover / banner”, so the whole brand sits in one place and anything made later can use them.
          </p>
        )}
        {isOwner && (
          <form action={keepCovers} className="mt-3">
            <button className={upToDate ? "btn-secondary" : "btn"} disabled={trying}>
              {kept ? "Keep them again" : "Keep these covers in my Brand Kit"}
            </button>
            <p className="hint mt-2">
              {trying
                ? "You are trying a design that is not saved. Press “Save design and words” below first; the saved design is the one that is kept."
                : "Draws every size in your saved design and replaces the set kept before. Your profile picture in the kit is replaced only if it is empty or was put there by this page; a photo you chose yourself is left alone. It takes about half a minute."}
            </p>
          </form>
        )}
      </section>

      <section className="card mb-6">
        <h2 className="mb-3 text-lg font-semibold">Design and words</h2>
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Try a design">
          {COVER_STYLES.map((option) => (
            <a
              key={option.key}
              href={`/brain/kit/covers?style=${option.key}`}
              aria-current={option.key === style ? "true" : undefined}
              title={option.note}
              className={`rounded-full border px-3 py-1 text-sm font-medium ${option.key === style ? "border-accent bg-accent text-accent-text" : "border-border text-muted hover:text-text"}`}
            >
              {option.label}
            </a>
          ))}
        </div>
        <p className="hint mb-4">
          {COVER_STYLES.find((option) => option.key === style)?.note} Pressing a design shows it below at once;{" "}
          {style === facts.settings.style ? "this one is your saved design." : "press Save to keep it."}
        </p>
        <form action={saveCovers} className="space-y-3">
          <fieldset disabled={!isOwner} className="space-y-3">
            <input type="hidden" name="style" value={style} />
            <div>
              <label className="label" htmlFor="line">The line under your name</label>
              <input className="input" id="line" name="line" maxLength={COVER_LIMITS.line} defaultValue={facts.settings.line} placeholder={facts.text.line || "What your channel gives people, in one line"} />
              <p className="hint mt-1">Leave empty to use your tagline from the Brand Kit. One short line reads best.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((index) => (
                <div key={index}>
                  <label className="label" htmlFor={`topic_${index + 1}`}>Topic {index + 1}</label>
                  <input className="input" id={`topic_${index + 1}`} name={`topic_${index + 1}`} maxLength={COVER_LIMITS.topic} defaultValue={facts.settings.topics[index] ?? ""} placeholder={topics[index] ?? "A topic"} />
                </div>
              ))}
            </div>
            <p className="hint">Up to three short topics, shown as labels. Leave them empty to use your three largest content pillars.</p>
            <div>
              <label className="label" htmlFor="note">A short note beside your handle (optional)</label>
              <input className="input" id="note" name="note" maxLength={COVER_LIMITS.note} defaultValue={facts.settings.note} placeholder="New videos every week" />
            </div>
            {isOwner && <button className="btn">Save design and words</button>}
          </fieldset>
        </form>
        {!facts.logoAssetId && <p className="mt-3 rounded-lg border border-warn px-3 py-2 text-sm">No logo is set in the Brand Kit, so the covers show your initials. Upload your logo in Brand Kit and they will use it.</p>}
        {!facts.text.handle && <p className="hint mt-2">Add your handle in the Brand Kit to have it shown on the covers.</p>}
      </section>

      <ul className="space-y-6">
        {COVERS.map((cover) => (
          <li key={cover.key} className="card">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">{cover.label}</h2>
                <p className="hint mt-1">
                  {cover.width} × {cover.height} pixels, PNG.
                </p>
              </div>
              <a href={`${src(cover.key)}&download=1`} className="btn" download={cover.file}>
                Download
              </a>
            </div>
            <div className={cover.layout === "wide" ? "" : "flex flex-wrap items-end gap-4"}>
              {/* The picture is drawn by this app for the signed-in owner; a plain image shows it as it will be uploaded. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src(cover.key)}
                alt={`${cover.label} for ${brand.name}`}
                width={cover.width}
                height={cover.height}
                loading="lazy"
                className={`rounded-lg border border-border ${cover.layout === "wide" ? "h-auto w-full" : cover.key === "google" ? "h-[120px] w-[120px]" : cover.key === "meta" ? "h-48 w-48" : cover.layout === "highlight" ? "h-72 w-auto" : "h-56 w-56"}`}
              />
              {cover.key === "highlight" &&
                topics.map((topic, index) => (
                  <div key={topic} className="flex flex-col items-start gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src("highlight", `&t=${index}`)} alt={`Highlight cover for ${topic}`} width={cover.width} height={cover.height} loading="lazy" className="h-72 w-auto rounded-lg border border-border" />
                    <a href={`${src("highlight", `&t=${index}`)}&download=1`} className="btn-secondary min-h-8 px-2 text-xs" download>
                      Download “{topic}”
                    </a>
                  </div>
                ))}
            </div>
            <p className="mt-3 text-sm">
              <span className="font-medium">Where it goes:</span> {cover.where}
            </p>
            <p className="hint mt-1">{cover.note}</p>
          </li>
        ))}
      </ul>

      <section className="card mt-6 scroll-mt-4" id="profiles">
        <h2 className="mb-2 text-lg font-semibold">Profile texts</h2>
        <p className="hint mb-4">
          The words each channel asks for, written from your Brand Kit so the brand says the same thing everywhere, and each kept within
          the length its platform is known to accept (the platform&apos;s own counter has the final word). Edit any of them, save, and use
          Copy to paste each into its channel.{" "}
          {storedProfiles
            ? storedProfiles.by === "writer"
              ? `These were drafted by your AI writer${storedProfiles.model ? ` (${storedProfiles.model})` : ""}; read them before using them.`
              : storedProfiles.by === "owner"
                ? "These are as you last saved them."
                : "These were assembled from your Brand Kit."
            : "This first set was assembled from your Brand Kit and is not saved yet."}
        </p>
        <form action={saveProfiles} className="space-y-6">
          <fieldset disabled={!isOwner} className="space-y-6">
            {profileChannels.map((channel) => (
              <div key={channel}>
                <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{channel}</h3>
                <div className="space-y-4">
                  {PROFILE_FIELDS.filter((field) => field.channel === channel).map((field) => (
                    <ProfileText key={`${field.key}-${storedProfiles?.at ?? "new"}`} name={field.key} label={field.label} limit={field.limit} rows={field.rows} defaultValue={profiles[field.key]} where={field.where} note={field.note} disabled={!isOwner} />
                  ))}
                </div>
              </div>
            ))}
            {isOwner && <button className="btn">Save profile texts</button>}
          </fieldset>
        </form>
        <div className="mt-4">
          <AiTaskStatus task={profileTask} />
        </div>
        {isOwner && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
            <form action={writeProfiles}>
              <input type="hidden" name="how" value="writer" />
              <button className="btn-secondary" disabled={drafting}>{drafting ? "Your writer is drafting…" : "Have my AI writer draft them"}</button>
            </form>
            <form action={writeProfiles}>
              <input type="hidden" name="how" value="kit" />
              <button className="btn-secondary">Write them again from my Brand Kit</button>
            </form>
          </div>
        )}
        <p className="hint mt-2">
          Both buttons replace the texts above. The writer&apos;s draft is checked before it is kept: a text that is missing, far too long,
          or claims something your Brand Kit does not say (follower numbers, awards, years of experience) is replaced by the one
          assembled from your kit. To change what they are written from, edit the tagline, mission, audience and profile links in the
          Brand Kit, and the line and topics at the top of this page.
        </p>
      </section>
    </div>
  );
}
