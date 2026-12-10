import { addPresenterLook, changePresenterLook, savePresenterSettings } from "@/app/presenter-actions";
import { MAX_LOOKS, readyLooks, type LookStatus, type PresenterCorner, type PresenterCovers, type PresenterSettings } from "@/lib/media/presenter-core";

// Settings → Presenter: the owner in their own videos. Their looks (clips of
// them in different outfits) take turns, their lips are synced to their
// cloned voice, and the work is done by the free GitHub worker.

type Asset = { id: string; title: string };

const CORNER_LABEL: Record<PresenterCorner, string> = {
  lower_left: "Lower left, below the captions (recommended)",
  lower_right: "Lower right, below the captions (Instagram's buttons run down this side)",
};

const COVERS_LABEL: Record<PresenterCovers, string> = {
  half: "About half of them (a mix: the rest keep the usual cover)",
  all: "Every cover",
  none: "None (covers show only the words)",
};

const STATUS: Record<LookStatus, { label: string; tone: string }> = {
  waiting: { label: "Waiting to be prepared", tone: "border-warn text-warn" },
  preparing: { label: "Being prepared", tone: "border-warn text-warn" },
  ready: { label: "Ready", tone: "border-accent text-accent" },
  failed: { label: "Could not be prepared", tone: "border-danger text-danger" },
};

const when = (iso: string | null, zone: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : null;

export function PresenterSettingsCard({ presenter, recordings, videos, isOwner, timezone }: { presenter: PresenterSettings; recordings: Asset[]; videos: Asset[]; isOwner: boolean; timezone: string }) {
  const ready = readyLooks(presenter).length;
  const badge = !presenter.enabled ? { text: "Off", tone: "border-border text-muted" } : ready > 0 ? { text: `On · ${ready} look${ready === 1 ? "" : "s"} ready`, tone: "border-accent text-accent" } : { text: "Waiting for a look", tone: "border-warn text-warn" };
  const lookIds = new Set(presenter.looks.map((l) => l.id));
  const freeVideos = videos.filter((v) => !lookIds.has(v.id));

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
            <span>The clips and the recording are of me, and I agree to their use to make videos of me speaking words I approve.</span>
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
            <span className="label">Covers that show you</span>
            <select name="covers" className="input" defaultValue={presenter.covers}>
              {(Object.keys(COVERS_LABEL) as PresenterCovers[]).map((c) => (
                <option key={c} value={c}>{COVERS_LABEL[c]}</option>
              ))}
            </select>
            <span className="hint mt-1 block">
              On covers of videos that show you: you cut out of one of your looks, beside the words on a long video&apos;s
              thumbnail and below them on a vertical cover. Which covers is fixed per post, so a cover stays the same if remade.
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
            const status = look.paused ? { label: "Paused", tone: "border-border text-muted" } : STATUS[look.status];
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
            <input name="look_label" className="input" maxLength={40} placeholder="Navy shirt" />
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
    </section>
  );
}
