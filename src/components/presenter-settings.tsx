import { addPresenterLook, addPresenterPhoto, changeCoverStyle, changePresenterLook, changePresenterPhoto, savePresenterSettings } from "@/app/presenter-actions";
import { allCoverStyles, styleSummary } from "@/lib/media/cover-style-core";
import { COVER_SHARE_STEPS, LOOK_LABEL_MAX, MAX_CUSTOM_STYLES, MAX_LOOKS, MAX_PHOTOS, readyLooks, type LookStatus, type PresenterCorner, type PresenterSettings } from "@/lib/media/presenter-core";
import { coverShareLabel, everyStyleOff, photoChoices, shareStep, type LibraryPicture } from "@/lib/media/presenter-settings-core";
import { CoverStyleForm } from "./cover-style-form";
import { CoverStylePreview, type CoverColors } from "./cover-style-preview";

// Settings → Presenter: the owner in their own videos. Their looks (clips of
// them in different outfits) take turns, their lips are synced to their
// cloned voice, and the work is done by the free GitHub worker. Covers of
// those videos can show them too: from their looks or their photos, in the
// cover styles they keep switched on.

type Asset = { id: string; title: string };

const CORNER_LABEL: Record<PresenterCorner, string> = {
  lower_left: "Lower left, below the captions (recommended)",
  lower_right: "Lower right, below the captions (Instagram's buttons run down this side)",
};

const STATUS: Record<LookStatus, { label: string; tone: string }> = {
  waiting: { label: "Waiting to be prepared", tone: "border-warn text-warn" },
  preparing: { label: "Being prepared", tone: "border-warn text-warn" },
  ready: { label: "Ready", tone: "border-accent text-accent" },
  failed: { label: "Could not be prepared", tone: "border-danger text-danger" },
};
const PAUSED = { label: "Paused", tone: "border-border text-muted" };

const when = (iso: string | null, zone: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : null;

export function PresenterSettingsCard({
  presenter,
  recordings,
  videos,
  pictures,
  colors,
  isOwner,
  timezone,
}: {
  presenter: PresenterSettings;
  recordings: Asset[];
  videos: Asset[];
  // Pictures in the Media library, offered as photos for covers when the owner put them there.
  pictures: LibraryPicture[];
  // The Brand Kit's colours, for the sketches of the cover styles.
  colors: CoverColors;
  isOwner: boolean;
  timezone: string;
}) {
  const ready = readyLooks(presenter).length;
  const badge = !presenter.enabled ? { text: "Off", tone: "border-border text-muted" } : ready > 0 ? { text: `On · ${ready} look${ready === 1 ? "" : "s"} ready`, tone: "border-accent text-accent" } : { text: "Waiting for a look", tone: "border-warn text-warn" };
  const lookIds = new Set(presenter.looks.map((l) => l.id));
  const freeVideos = videos.filter((v) => !lookIds.has(v.id));
  const freePictures = photoChoices(pictures, presenter);
  const styles = allCoverStyles(presenter);
  const styleList = styles.map((s) => ({ key: s.key, name: s.name, spec: s.spec }));
  const allOff = everyStyleOff(presenter);

  return (
    <section className="card mb-6" id="presenter">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Presenter</h2>
        <span className={`badge ${badge.tone}`}>{badge.text}</span>
      </div>
      <p className="hint">
        You in your own videos: full screen for the opening (3 to 5 seconds in a short video, 1 to 2 minutes in a long one),
        then in a circle in a corner to the end, your lips moving with your cloned voice. Your looks (clips of you in different
        outfits) take turns, so videos do not all look the same. Everything is made by the free GitHub worker with open-source
        tools, in up to 14 parts side by side: a short video takes about half an hour, a long one about an hour and a half.
      </p>

      <form action={savePresenterSettings} className="mt-4 space-y-4">
        <fieldset disabled={!isOwner} className="space-y-4">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="enabled" className="mt-1" defaultChecked={presenter.enabled} />
            <span>
              <span className="font-medium">Show me in my videos</span>
              <span className="hint block">Off: videos are made as before, with pictures and the narrator.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consent" className="mt-1" defaultChecked={presenter.consent} />
            <span>The clips, the photos and the recording are of me, and I agree to their use to make videos of me speaking words I approve, and covers that show me.</span>
          </label>

          <label className="block text-sm">
            <span className="label">The recording of your voice</span>
            <select name="voice_asset" className="input" defaultValue={presenter.voiceAssetId ?? ""}>
              <option value="">Choose an audio file from the Media library</option>
              {recordings.map((r) => (
                <option key={r.id} value={r.id}>{r.title}</option>
              ))}
            </select>
            <span className="hint mt-1 block">20 to 30 seconds of you speaking naturally, in a quiet room, with no music. Your cloned voice is made from it (English only for now).</span>
          </label>

          <div className="text-sm">
            <p className="label">Which videos show you</p>
            <label className="flex items-start gap-2">
              <input type="radio" name="scope" value="all" className="mt-1" defaultChecked={presenter.scope === "all"} />
              <span>Every video in English, short and long. You can switch it off for any post on its page.</span>
            </label>
            <label className="mt-1 flex items-start gap-2">
              <input type="radio" name="scope" value="shorts" className="mt-1" defaultChecked={presenter.scope === "shorts"} />
              <span>Every short video (Reels and Shorts) in English; long videos keep the narrator.</span>
            </label>
            <label className="mt-1 flex items-start gap-2">
              <input type="radio" name="scope" value="chosen" className="mt-1" defaultChecked={presenter.scope === "chosen"} />
              <span>Only the posts I switch on, on each post&apos;s page.</span>
            </label>
            <p className="hint mt-1">
              A long video shows you once a look has its 16:9 close-up (made with the look); its Instagram teaser is cut from
              its opening, so it shows you too. Carousels and Hindi posts keep the usual pictures. Videos made before you switch
              this on keep the narrator unless you regenerate their voiceover.
            </p>
          </div>

          <div className="text-sm">
            <p className="label">Where your cloned voice is used</p>
            <label className="flex items-start gap-2">
              <input type="radio" name="voice_scope" value="presenter" className="mt-1" defaultChecked={presenter.voiceScope === "presenter"} />
              <span>Only in videos that show me (a face always speaks in its own voice).</span>
            </label>
            <label className="mt-1 flex items-start gap-2">
              <input type="radio" name="voice_scope" value="all" className="mt-1" defaultChecked={presenter.voiceScope === "all"} />
              <span>Every English video, long ones too. Hindi posts keep the Hindi voice chosen under Voice.</span>
            </label>
          </div>

          <label className="block text-sm">
            <span className="label">Covers that show me</span>
            <select name="cover_share" className="input" defaultValue={String(shareStep(presenter.coverShare))}>
              {COVER_SHARE_STEPS.map((s) => (
                <option key={s} value={s}>{coverShareLabel(s)}</option>
              ))}
            </select>
            <span className="hint mt-1 block">
              The rest keep the usual cover (the words over the video&apos;s first picture), and only videos in your cloned voice can
              have a cover that shows you; each post keeps its kind of cover if its video is made again.
            </span>
          </label>

          <label className="block text-sm">
            <span className="label">Where the circle sits after the hook</span>
            <select name="corner" className="input" defaultValue={presenter.corner}>
              {(Object.keys(CORNER_LABEL) as PresenterCorner[]).map((c) => (
                <option key={c} value={c}>{CORNER_LABEL[c]}</option>
              ))}
            </select>
            <span className="hint mt-1 block">If your watermark sits in the same top corner, the circle moves to the other side.</span>
          </label>
          {isOwner && <button className="btn">Save presenter</button>}
        </fieldset>
      </form>

      <h3 className="mt-6 font-semibold">Your looks</h3>
      {presenter.looks.length === 0 ? (
        <p className="hint mt-1">No looks yet. Add one below.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
          {presenter.looks.map((look) => {
            const status = look.paused ? PAUSED : STATUS[look.status];
            const used = when(look.lastUsedAt, timezone);
            return (
              <li key={look.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {look.label} <span className={`badge ml-1 ${status.tone}`}>{status.label}</span>
                  </p>
                  <p className="hint">
                    {look.blur ? "Background softened. " : ""}
                    {look.status === "ready" ? `${look.wideHdAssetId ? "Long videos too" : "Short videos only"}${look.cutoutAssetId ? ", and covers" : ""}. ` : ""}
                    {used ? `Last used ${used}.` : look.status === "ready" ? "Not used yet." : ""}
                    {look.error && look.status !== "ready" ? ` ${look.error}` : ""}
                  </p>
                </div>
                {isOwner && (
                  <form action={changePresenterLook} className="flex flex-wrap gap-2">
                    <input type="hidden" name="look_id" value={look.id} />
                    <button className="btn-secondary" name="op" value={look.paused ? "resume" : "pause"}>{look.paused ? "Resume" : "Pause"}</button>
                    {(look.status === "failed" || look.status === "ready") && <button className="btn-secondary" name="op" value="redo">Prepare again</button>}
                    <button className="btn-secondary text-danger" name="op" value="remove">Remove</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {isOwner && presenter.looks.length < MAX_LOOKS && (
        <form action={addPresenterLook} className="mt-4 space-y-3 rounded-lg border border-border p-3">
          <p className="font-medium">Add a look</p>
          <label className="block text-sm">
            <span className="label">A video of you, from the Media library</span>
            <select name="look_asset" className="input" defaultValue="">
              <option value="">Choose a video</option>
              {freeVideos.map((v) => (
                <option key={v.id} value={v.id}>{v.title}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="label">What you wear in it</span>
            <input name="look_label" className="input" maxLength={LOOK_LABEL_MAX} placeholder="Navy shirt" />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="look_blur" className="mt-1" />
            <span>Soften the background (for a clip with something behind you that should not be seen).</span>
          </label>
          <button className="btn">Add look</button>
          <p className="hint">
            Best: 8 to 30 seconds of you facing the camera, head and shoulders in view, face well lit, mouth closed or talking
            naturally. Only the first 8 seconds are used, played forwards and back. Use clips without a watermark or another
            company&apos;s logo. For long videos, a landscape clip, or a vertical one filmed from a little further away, gives
            the best 16:9 close-up; a plain wall behind your head gives the cleanest cut-out for covers. Each look is prepared
            once (about an hour and a quarter, with its 16:9 close-up for long videos and a cut-out of you for covers) and then
            reused.
          </p>
        </form>
      )}

      <h3 className="mt-6 scroll-mt-4 font-semibold" id="presenter-photos">Photos of me for covers</h3>
      <p className="hint mt-1">Photos are prepared on the worker (your face found, a cut-out made) and then take turns with your looks on covers.</p>
      {presenter.photos.length === 0 ? (
        <p className="hint mt-1">No photos yet. Covers use your looks; add a photo below for more variety.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
          {presenter.photos.map((photo) => {
            const status = photo.paused ? PAUSED : STATUS[photo.status];
            const used = when(photo.lastUsedAt, timezone);
            return (
              <li key={photo.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {photo.label} <span className={`badge ml-1 ${status.tone}`}>{status.label}</span>
                  </p>
                  <p className="hint">
                    {photo.status === "ready" ? (photo.cutoutAssetId ? "The whole photo and a cut-out of you. " : "The whole photo only (no cut-out, so not in the cut-out styles). ") : ""}
                    {used ? `Last used ${used}.` : photo.status === "ready" ? "Not used yet." : ""}
                    {photo.error && photo.status !== "ready" ? ` ${photo.error}` : ""}
                  </p>
                </div>
                {isOwner && (
                  <form action={changePresenterPhoto} className="flex flex-wrap gap-2">
                    <input type="hidden" name="photo_id" value={photo.id} />
                    <button className="btn-secondary" name="op" value={photo.paused ? "resume" : "pause"}>{photo.paused ? "Resume" : "Pause"}</button>
                    {(photo.status === "failed" || photo.status === "ready") && <button className="btn-secondary" name="op" value="redo">Prepare again</button>}
                    <button className="btn-secondary text-danger" name="op" value="remove">Remove</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {isOwner && presenter.photos.length < MAX_PHOTOS && (
        <form action={addPresenterPhoto} className="mt-4 space-y-3 rounded-lg border border-border p-3">
          <p className="font-medium">Add a photo</p>
          <label className="block text-sm">
            <span className="label">A photo of you, from the Media library</span>
            <select name="photo_asset" className="input" defaultValue="" required>
              <option value="">Choose a photo</option>
              {freePictures.map((v) => (
                <option key={v.id} value={v.id}>{v.title}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="label">A name for it (optional)</span>
            <input name="photo_label" className="input" maxLength={LOOK_LABEL_MAX} placeholder="Blue jacket, outdoors" />
          </label>
          <button className="btn">Add photo</button>
          <p className="hint">
            Best: a sharp, well-lit photo of you facing the camera, head and shoulders in view, without a watermark or another
            company&apos;s logo. A plain background behind your head gives the cleanest cut-out. At most {MAX_PHOTOS} photos.
          </p>
        </form>
      )}

      <h3 className="mt-6 scroll-mt-4 font-semibold" id="cover-styles">Cover styles</h3>
      <p className="hint mt-1">How covers that show you are drawn. The built-in styles can be switched off; styles you add can also be changed or removed.</p>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {styles.map((s) => (
          <li key={s.key} className="flex flex-wrap gap-3 rounded-lg border border-border p-2">
            <CoverStylePreview spec={s.spec} colors={colors} label={`Sketch of “${s.name}”: ${styleSummary(s.spec)}`} dim={!s.on} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">
                {s.name}
                {!s.builtIn && <span className="badge ml-1">Added</span>}
              </p>
              <p className="hint mt-0.5 text-xs">{styleSummary(s.spec)}.</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {isOwner ? (
                  <form action={changeCoverStyle}>
                    <input type="hidden" name="style" value={s.key} />
                    <button name="op" value={s.on ? "off" : "on"} role="switch" aria-checked={s.on} aria-label={s.name} title={s.on ? "Switch off" : "Switch on"} className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium">
                      <span className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition ${s.on ? "bg-accent" : "bg-border"}`}>
                        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${s.on ? "left-[1.125rem]" : "left-0.5"}`} />
                      </span>
                      {s.on ? "On" : "Off"}
                    </button>
                  </form>
                ) : (
                  <span className={`badge ${s.on ? "border-accent text-accent" : ""}`}>{s.on ? "On" : "Off"}</span>
                )}
                {isOwner && !s.builtIn && (
                  <form action={changeCoverStyle}>
                    <input type="hidden" name="style" value={s.key} />
                    <button name="op" value="remove" className="min-h-8 cursor-pointer text-xs font-medium text-danger">Remove</button>
                  </form>
                )}
              </div>
            </div>
            {isOwner && !s.builtIn && (
              <details className="basis-full">
                <summary className="cursor-pointer text-xs font-medium text-accent">Change this style</summary>
                <div className="mt-2">
                  <CoverStyleForm key={`${s.name}:${JSON.stringify(s.spec)}`} initial={{ key: s.key, name: s.name, spec: s.spec }} others={styleList} colors={colors} submitLabel="Save style" />
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
      <p className={`mt-2 text-sm ${allOff ? "font-medium text-warn" : "text-muted"}`}>Styles take turns; a campaign keeps one style. If every style is off, covers do not show you.</p>

      {isOwner && presenter.customStyles.length < MAX_CUSTOM_STYLES && (
        <div className="mt-4 space-y-3 rounded-lg border border-border p-3">
          <p className="font-medium">Add a style</p>
          <CoverStyleForm key={presenter.customStyles.map((c) => c.id).join(",")} others={styleList} colors={colors} submitLabel="Add style" />
        </div>
      )}
    </section>
  );
}
