import type { SupabaseClient } from "@supabase/supabase-js";
import { InPlaceForm } from "@/components/in-place-form";
import { checkTeraboxNow, connectTerabox, moveToArchiveNow, saveArchiveSettings, updateTeraboxLogin } from "@/app/archive-actions";
import { archivePlan, archiveTarget, readArchiveHealth, readArchiveSettings } from "@/lib/storage/archive";
import { ARCHIVE_DAY_CHOICES, ARCHIVE_FOLDER, DEFAULT_ARCHIVE_DAYS, KIND_TEXT } from "@/lib/storage/terabox-core";
import { mbText } from "@/lib/storage/cleanup-core";
import type { TargetRow } from "@/lib/storage";

function CookieSteps() {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm">
      <li>On a computer, sign in at terabox.com (Chrome or Edge).</li>
      <li>
        Press <span className="font-medium">F12</span> → <span className="font-medium">Application</span> → Storage →{" "}
        <span className="font-medium">Cookies</span> → https://www.terabox.com.
      </li>
      <li>
        Find <span className="font-medium">ndus</span> in the list and copy its <span className="font-medium">Value</span>, then paste it below.
      </li>
    </ol>
  );
}

function DaysSelect({ value }: { value: number | null }) {
  return (
    <select name="afterDays" defaultValue={String(value ?? DEFAULT_ARCHIVE_DAYS)} className="input mt-1 w-auto">
      {ARCHIVE_DAY_CHOICES.map((d) => (
        <option key={d} value={String(d)}>
          {d} days after going out on every channel
        </option>
      ))}
    </select>
  );
}

// The TeraBox archive on the Storage page: connect it, see how it is doing,
// and choose when published videos move there.
export async function TeraboxArchivePanel({ db, brandId, targets, used, isOwner, zone }: { db: SupabaseClient; brandId: string; targets: TargetRow[]; used: Map<string, number>; isOwner: boolean; zone: string }) {
  const target = archiveTarget(targets);
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone });

  if (!target) {
    if (!isOwner) return null;
    return (
      <section id="terabox" className="card mb-6 space-y-3">
        <div>
          <h2 className="font-semibold">TeraBox archive for published videos</h2>
          <p className="hint mt-1 text-sm">
            Moves published videos from your main storage to your TeraBox account some days after they went out on every channel, once a night
            from 1 am (your time; “Move due videos now” below does it at once). They still play
            in the app (streamed from TeraBox), and the TeraBox app shows them in “{ARCHIVE_FOLDER.slice(1)}”, in a folder for the month and
            inside it one for the day each video was published (for example 2026-11 → 2026-11-25). Covers, words and voiceovers stay here. New
            videos are never saved to TeraBox. Each video is played back from TeraBox before its copy here is deleted, and the connection is checked
            once a day.
          </p>
        </div>
        <p className="rounded-lg border border-warn px-3 py-2 text-sm">
          <span className="font-semibold">Unofficial connection.</span> TeraBox gives developer access to approved partners only, so the app signs in
          the way TeraBox&apos;s own website does, with your login cookie. TeraBox can change this without notice and its terms may not allow it.
          When it stops working you get an alert (also on your phone), it shows in Needs me and in System check, and no video is lost: moving waits
          until it is fixed. The login is kept encrypted, and the app only works in its own folder.
        </p>
        <CookieSteps />
        <InPlaceForm action={connectTerabox} submitLabel="Connect TeraBox" className="space-y-2">
          <label className="block text-sm">
            The “ndus” value
            <input type="password" name="cookie" required autoComplete="off" className="input mt-1" placeholder="Paste here; it works like a password" />
          </label>
          <label className="block text-sm">
            Move published videos
            <DaysSelect value={DEFAULT_ARCHIVE_DAYS} />
          </label>
          <p className="hint text-xs">Connecting uploads a tiny test file to TeraBox, checks it and deletes it.</p>
        </InPlaceForm>
      </section>
    );
  }

  const [settings, health] = await Promise.all([readArchiveSettings(db, brandId), readArchiveHealth(db, brandId)]);
  const plan = settings.afterDays ? await archivePlan(db, brandId, settings.afterDays).catch(() => null) : null;
  const { count: archived } = await db.from("media_assets").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("storage_target_id", target.id);
  const broken = health.state === "broken" && health.kind ? KIND_TEXT[health.kind] : null;

  return (
    <section id="terabox" className="card mb-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">TeraBox archive for published videos</h2>
        <span className={`badge ${broken ? "border-danger text-danger" : health.state === "ok" ? "text-ok" : ""}`}>{broken ? "Stopped" : health.state === "ok" ? "Working" : "Not checked yet"}</span>
      </div>
      {broken && (
        <div role="alert" className="rounded-lg border border-danger px-3 py-2 text-sm">
          <p className="font-semibold text-danger">{broken.title}</p>
          <p className="mt-1">{broken.fix}</p>
          {health.message && <p className="hint mt-1 text-xs">Details: {health.message}</p>}
          {health.since && <p className="hint text-xs">Since {when(health.since)}.</p>}
        </div>
      )}
      <p className="text-sm">
        {archived ?? 0} video{archived === 1 ? "" : "s"} in TeraBox ({mbText(used.get(target.id) ?? 0)}).{" "}
        {settings.afterDays
          ? `${plan ? `${plan.due.length} due to move now. ` : ""}Videos move ${settings.afterDays} days after going out on every channel.`
          : "Moving is paused."}
        {health.lastOk ? ` Last good check: ${when(health.lastOk)}.` : ""}
      </p>
      <p className="hint text-xs">
        Archived videos play in the app from TeraBox (a moment slower to start). To post one again, open the post and press “Bring back to main
        storage”. In the TeraBox app they are in “{ARCHIVE_FOLDER.slice(1)}” → month → day published: please do not rename or move them there, or
        they stop playing here. Before a copy here is deleted, the video is played back from TeraBox and compared with the original; the connection
        and one archived video are checked again once a day.
      </p>
      {isOwner && (
        <div className="grid gap-3 md:grid-cols-2">
          <InPlaceForm action={saveArchiveSettings} submitLabel="Save" className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">When videos move</p>
            <select name="afterDays" defaultValue={settings.afterDays ? String(settings.afterDays) : "off"} className="input w-auto">
              <option value="off">Paused (nothing moves)</option>
              {ARCHIVE_DAY_CHOICES.map((d) => (
                <option key={d} value={String(d)}>
                  {d} days after going out on every channel
                </option>
              ))}
            </select>
          </InPlaceForm>
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">Now</p>
            <InPlaceForm action={moveToArchiveNow} submitLabel="Move due videos now" className="flex flex-wrap items-center gap-2">
              <span className="hint text-xs">Otherwise the app moves them by itself.</span>
            </InPlaceForm>
            <InPlaceForm action={checkTeraboxNow} submitLabel="Check the connection" className="flex flex-wrap items-center gap-2">
              <span className="hint text-xs">Uploads, finds and deletes a tiny test file.</span>
            </InPlaceForm>
          </div>
          <details className="rounded-lg border border-border p-3 md:col-span-2" open={Boolean(broken && health.kind === "login")}>
            <summary className="cursor-pointer text-sm font-medium">Update login</summary>
            <div className="mt-2 space-y-2">
              <p className="hint text-sm">Needed when TeraBox signs you out (you changed your password or signed out everywhere), or when the app says so.</p>
              <CookieSteps />
              <InPlaceForm action={updateTeraboxLogin} submitLabel="Save the new login" className="space-y-2">
                <input type="password" name="cookie" required autoComplete="off" className="input" placeholder="The new “ndus” value" />
              </InPlaceForm>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
