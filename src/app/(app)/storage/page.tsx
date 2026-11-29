import type { Metadata } from "next";
import { HardDrive } from "lucide-react";
import { addStorageTarget, cleanUpStorageNow, removeStorageTarget, saveCleanupSettings, testStorageTarget, toggleStorageTarget } from "@/app/storage-actions";
import { InPlaceForm } from "@/components/in-place-form";
import { loadCleanupPlan, lastCleanup, readCleanupSettings } from "@/lib/storage/cleanup";
import { NEW_FILE_GRACE_HOURS, PUBLISHED_DAY_CHOICES, REJECTED_GRACE_DAYS, mbText } from "@/lib/storage/cleanup-core";
import { isArchiveProvider } from "@/lib/storage/terabox-core";
import { TeraboxArchivePanel } from "@/components/terabox-archive-panel";
import { Flash, type FlashParams } from "@/components/flash";
import { BrainNav } from "@/components/brain-nav";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { loadTargets, usageByTarget, type TargetRow } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";
import { formatBytes } from "@/lib/campaigns/types";

export const metadata: Metadata = { title: "Storage" };
// "Clean up now" removes a few hundred files in one go.
export const maxDuration = 300;

const PROVIDER_LABEL: Record<string, string> = {
  cloudflare_r2: "Cloudflare R2",
  backblaze_b2: "Backblaze B2",
  s3_compatible: "S3-compatible",
  google_drive: "Google Drive",
  box: "Box",
};

export default async function StoragePage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const editable = canEdit(brand.role);
  const isOwner = brand.role === "owner";

  if (!(await tableReady(supabase, "storage_targets"))) {
    return (
      <div className="max-w-2xl">
        <h1 className="mb-4 text-2xl font-bold">Storage</h1>
        <div role="alert" className="card border-warn">
          <p className="text-sm">
            This page needs database migration <code>0008_storage_pool.sql</code>, which has not been applied yet. Until then,
            media is stored in the built-in storage.
          </p>
        </div>
      </div>
    );
  }

  const allTargets: TargetRow[] = await loadTargets(supabase, brand.id);
  // The TeraBox archive has its own section; the rest is the main storage.
  const targets = allTargets.filter((t) => !isArchiveProvider(t.provider));
  const used = await usageByTarget(supabase, brand.id);
  const capacity = targets.reduce((sum, t) => sum + Number(t.capacity_bytes), 0);
  const totalUsed = targets.reduce((sum, t) => sum + (used.get(t.id) ?? 0), 0);
  const pct = (u: number, c: number) => (c > 0 ? Math.min(100, Math.round((u / c) * 100)) : 0);
  const cleanupSettings = await readCleanupSettings(supabase, brand.id);
  const [plan, lastClean] = targets.length > 0 ? await Promise.all([loadCleanupPlan(supabase, brand.id, cleanupSettings), lastCleanup(supabase, brand.id)]) : [null, null];
  // Today's downloads per Backblaze storage (read-budget.ts).
  const budgets = targets.length > 0 ? await import("@/lib/storage/read-budget").then((m) => m.budgetView(supabase, brand.id)).catch(() => []) : [];
  const budgetOf = new Map(budgets.map((b) => [b.targetId, b]));
  const mbOf = (bytes: number) => `${Math.round(bytes / 1_000_000).toLocaleString("en-GB")} MB`;
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: brand.timezone || "Asia/Kolkata" });

  return (
    <div>
      <h1 className="text-2xl font-bold">Brand Brain: Storage</h1>
      <BrainNav current="/storage" />
      <p className="hint mb-4 mt-1">
        Connect one or more storage accounts. The media library shows them as one, and each new file goes to the target with the most room.
      </p>
      <details className="card mb-4 text-sm">
        <summary className="cursor-pointer font-semibold">Free downloads and a second Backblaze account</summary>
        <div className="mt-2 space-y-2">
          <p>
            Each Backblaze account can be read for free about 1 GB a day (it renews at 5:30 am India time). The app counts what it reads: posts
            going out always come first; watching videos here (a light 360p copy plays) and work that can wait pause when the rest of the day is
            needed by today&apos;s scheduled posts.
          </p>
          <p>
            For twice the free downloads, add a second Backblaze account: sign up with another email at backblaze.com, create a bucket and an
            application key, then “Add storage” below with the same priority as the first. New finished videos then go to whichever account has
            less stored and fewer downloads ahead of it, so both fill up and are read evenly. Two buckets in one account share one allowance, so
            use one bucket per account.
          </p>
        </div>
      </details>
      <Flash {...flash} />

      <section className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="card">
          <p className="hint">Total capacity</p>
          <p className="mt-1 text-2xl font-bold">{formatBytes(capacity) || "0 B"}</p>
        </div>
        <div className="card">
          <p className="hint">Used</p>
          <p className="mt-1 text-2xl font-bold">{formatBytes(totalUsed) || "0 B"}</p>
          <p className="hint">{pct(totalUsed, capacity)}% of total</p>
        </div>
        <div className="card">
          <p className="hint">Targets connected</p>
          <p className="mt-1 text-2xl font-bold">{targets.filter((t) => t.enabled).length} active</p>
          <p className="hint">{targets.length} in total</p>
        </div>
      </section>

      {targets.length === 0 ? (
        <p className="hint card mb-6">No storage connected yet. Until one is added, media uses the built-in storage (1 GB, 500 MB per file).</p>
      ) : (
        <ul className="mb-6 space-y-3">
          {targets.map((t) => {
            const u = used.get(t.id) ?? 0;
            const c = Number(t.capacity_bytes);
            const p = pct(u, c);
            return (
              <li key={t.id} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-muted" />
                    <h2 className="font-semibold">{t.name}</h2>
                    <span className="badge">{PROVIDER_LABEL[t.provider] ?? t.provider}</span>
                    {!t.enabled && <span className="badge">Paused</span>}
                    {p >= 90 && <span className="badge border-warn text-warn">Nearly full</span>}
                  </div>
                  <span className="hint">
                    {formatBytes(u)} of {formatBytes(c)} · {p}%
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-surface-2">
                  <div className="h-2 rounded-full bg-accent" style={{ width: `${p}%` }} />
                </div>
                <p className="hint mt-2">Bucket: {t.bucket} · priority {t.priority}</p>
                {budgetOf.has(t.id) && (() => {
                  const b = budgetOf.get(t.id)!;
                  const share = Math.min(100, Math.round((b.used / b.budget) * 100));
                  return (
                    <div className="mt-2 text-sm">
                      <p>
                        Free downloads today: <span className="font-medium">{mbOf(b.used)}</span> of about {mbOf(b.budget)} used
                        {b.reserve > 0 ? <> · {mbOf(b.reserve)} kept for today&apos;s scheduled posts</> : null}
                        {b.previewsPaused ? <span className="badge ml-2 border-warn text-warn">Previews and background work paused</span> : null}
                      </p>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                        <div className={`h-1.5 rounded-full ${share >= 90 ? "bg-warn" : "bg-accent"}`} style={{ width: `${share}%` }} />
                      </div>
                    </div>
                  );
                })()}
                {isOwner && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <form action={testStorageTarget}>
                      <input type="hidden" name="id" value={t.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs">Test connection</button>
                    </form>
                    <form action={toggleStorageTarget}>
                      <input type="hidden" name="id" value={t.id} />
                      <input type="hidden" name="enabled" value={t.enabled ? "false" : "true"} />
                      <button className="btn-secondary min-h-8 px-3 text-xs">{t.enabled ? "Pause" : "Enable"}</button>
                    </form>
                    <form action={removeStorageTarget}>
                      <input type="hidden" name="id" value={t.id} />
                      <button className="btn-secondary min-h-8 px-3 text-xs text-danger">Remove</button>
                    </form>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {plan && (
        <section id="free-up" className="card mb-6 space-y-4">
          <div>
            <h2 className="font-semibold">Free up space</h2>
            <p className="hint mt-1 text-sm">
              Each video is made by the app and kept here until it goes out. Once a post is out, YouTube, Instagram and Facebook keep their own
              copies: the copy here is only used to play it in the app and to send it to a channel you add later. When a video is made again,
              its earlier build stays here unused.
            </p>
          </div>
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b border-border">
                <td className="py-2 pr-3">
                  <p className="font-medium">Earlier builds no post uses</p>
                  <p className="hint text-xs">Videos and voiceovers made again since; nothing plays or posts them.</p>
                </td>
                <td className="py-2 text-right tabular-nums">{plan.earlier.assets.length} files · {mbText(plan.earlier.bytes)}</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-2 pr-3">
                  <p className="font-medium">Rejected posts</p>
                  <p className="hint text-xs">Their videos and voiceovers, {REJECTED_GRACE_DAYS} days after you rejected them.</p>
                </td>
                <td className="py-2 text-right tabular-nums">{plan.rejected.assets.length} files · {mbText(plan.rejected.bytes)}</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-2 pr-3">
                  <p className="font-medium">Published posts</p>
                  <p className="hint text-xs">
                    {cleanupSettings.publishedDays
                      ? `Their videos and voiceovers, ${cleanupSettings.publishedDays} days after going out on every channel.`
                      : "Kept: choose below if they may go some days after going out."}
                  </p>
                </td>
                <td className="py-2 text-right tabular-nums">{cleanupSettings.publishedDays ? `${plan.published.assets.length} files · ${mbText(plan.published.bytes)}` : "Kept"}</td>
              </tr>
            </tbody>
          </table>
          <p className="hint text-xs">
            Never removed: your own uploads, the Brand Kit, covers, slide pictures, and every post not published yet. Files made in the last{" "}
            {NEW_FILE_GRACE_HOURS} hours are left alone. Each clean-up also deletes the hidden data the storage keeps of files deleted earlier.
          </p>
          {isOwner ? (
            <>
              <InPlaceForm action={cleanUpStorageNow} submitLabel="Clean up now" className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">Remove now</p>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="earlier" defaultChecked /> Earlier builds ({mbText(plan.earlier.bytes)})
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="rejected" defaultChecked /> Rejected posts ({mbText(plan.rejected.bytes)})
                </label>
                {cleanupSettings.publishedDays && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="published" /> Published posts ({mbText(plan.published.bytes)})
                  </label>
                )}
                <p className="hint text-xs">Removed files cannot be brought back. The posts, their words, covers and the copies on your channels stay.</p>
              </InPlaceForm>
              <InPlaceForm action={saveCleanupSettings} submitLabel="Save" className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">Automatic clean-up</p>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="auto" defaultChecked={cleanupSettings.auto} className="mt-1" />
                  <span>Clean up by itself every 6 hours: earlier builds, rejected posts after {REJECTED_GRACE_DAYS} days, and published posts if chosen below.</span>
                </label>
                <label className="block text-sm">
                  Published posts&apos; videos and voiceovers:{" "}
                  <select name="publishedDays" defaultValue={cleanupSettings.publishedDays ? String(cleanupSettings.publishedDays) : "keep"} className="input mt-1 w-auto">
                    <option value="keep">Keep them</option>
                    {PUBLISHED_DAY_CHOICES.map((d) => (
                      <option key={d} value={String(d)}>
                        Remove {d} days after going out on every channel
                      </option>
                    ))}
                  </select>
                </label>
                <p className="hint text-xs">A post that has not gone out on every channel (one failed or is still scheduled) always keeps its video.</p>
              </InPlaceForm>
            </>
          ) : (
            <p className="hint text-sm">Only the brand owner can remove files or change the clean-up.</p>
          )}
          <p className="hint text-xs">
            {lastClean
              ? `Last clean-up: ${when(lastClean.at)}${lastClean.by === "owner" ? " (by you)" : " (automatic)"}, freed ${mbText(lastClean.bytes + lastClean.hiddenBytes)}.`
              : "No clean-up has run yet."}{" "}
            Automatic clean-up is {cleanupSettings.auto ? "on" : "off"}.
          </p>
        </section>
      )}

      <TeraboxArchivePanel db={supabase} brandId={brand.id} targets={allTargets} used={used} isOwner={isOwner} zone={brand.timezone || "Asia/Kolkata"} />

      {editable && !isOwner && <p className="hint mb-6">Only the brand owner can connect or change storage.</p>}

      {isOwner && !targets.some((t) => t.provider === "box") && (
        <section className="card mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Box</h2>
            <p className="hint mt-1">
              Uses your own Box account, with 10 GB free on the personal plan and no card. The app only works inside its own folder.
              Videos kept here go to YouTube and LinkedIn; Facebook and Instagram fetch videos by link, so they need the built-in
              storage or Backblaze B2.
            </p>
          </div>
          <a href="/api/box/connect" className="btn">Connect Box</a>
        </section>
      )}

      {isOwner && !targets.some((t) => t.provider === "google_drive") && (
        <section className="card mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Google Drive</h2>
            <p className="hint mt-1">
              Uses your own Google account, with 15 GB free (shared with Gmail and Google Photos) and no card. The app only sees the
              folder it creates. Videos kept here go to YouTube and LinkedIn; Facebook and Instagram fetch videos by link, so they
              need the built-in storage or Backblaze B2.
            </p>
          </div>
          <a href="/api/google/connect" className="btn">Connect Google Drive</a>
        </section>
      )}

      {isOwner && (
        <section className="card mb-6 space-y-4">
          <div>
            <h2 className="font-semibold">Connect a storage account</h2>
            <p className="hint mt-1">
              Connect only accounts you are entitled to: your own paid accounts, or one free account per provider. Creating
              extra free accounts just to stretch free limits breaks most providers&apos; terms, and a suspension would make every
              file on the account unavailable.
            </p>
          </div>
          <details className="rounded-lg border border-border px-3 py-2" open>
            <summary className="cursor-pointer text-sm font-semibold text-accent">Backblaze B2, step by step (free, no card, about 5 minutes)</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
              <li>Sign up at backblaze.com → B2 Cloud Storage (no card is asked for the free 10 GB).</li>
              <li>
                <span className="font-medium">Buckets → Create a Bucket</span>: a name of your own in lowercase (for example
                “nri-techie-media”), Files in Bucket: <span className="font-medium">Private</span> → Create a Bucket. On the bucket, copy
                the <span className="font-medium">Endpoint</span> (it looks like s3.us-west-004.backblazeb2.com).
              </li>
              <li>
                <span className="font-medium">Application Keys → Add a New Application Key</span>: any name; Allow access to Bucket(s): your
                bucket; Type of Access: <span className="font-medium">Read and Write</span> → Create New Key. Copy the{" "}
                <span className="font-medium">keyID</span> and the <span className="font-medium">applicationKey</span> at once: the second is
                shown only this once. Do not use the Master Application Key at the top of that page: Backblaze does not allow it here.
              </li>
              <li>
                Below: Provider Backblaze B2; Endpoint: what you copied; Bucket: the bucket&apos;s name; Access key ID: the keyID; Secret
                access key: the applicationKey. The region is read from the endpoint.
              </li>
              <li>
                After it connects, if the app says so: Buckets → your bucket → <span className="font-medium">CORS Rules</span> → “Share
                everything in this bucket with all HTTPS origins”, applied to the S3 Compatible API (or both) → Update CORS Rules. This lets
                your browser upload straight to the bucket.
              </li>
            </ol>
          </details>
          <form action={addStorageTarget} className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="name">Name</label>
              <input className="input" id="name" name="name" required minLength={2} maxLength={80} placeholder="Backblaze main" />
            </div>
            <div>
              <label className="label" htmlFor="provider">Provider</label>
              <select className="input" id="provider" name="provider" defaultValue="backblaze_b2">
                <option value="backblaze_b2">Backblaze B2 (10 GB free, no card needed)</option>
                <option value="cloudflare_r2">Cloudflare R2 (10 GB free, asks for a card)</option>
                <option value="s3_compatible">Other S3-compatible</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="endpoint">Endpoint</label>
              <input className="input font-mono" id="endpoint" name="endpoint" required placeholder="https://s3.us-west-004.backblazeb2.com (Backblaze) or https://<account-id>.r2.cloudflarestorage.com (R2)" />
            </div>
            <div>
              <label className="label" htmlFor="bucket">Bucket</label>
              <input className="input" id="bucket" name="bucket" required placeholder="creator-media" />
            </div>
            <div>
              <label className="label" htmlFor="region">Region</label>
              <input className="input" id="region" name="region" defaultValue="" placeholder="Backblaze: read from the endpoint · R2: auto" />
            </div>
            <div>
              <label className="label" htmlFor="capacity_gb">Capacity (GB)</label>
              <input className="input" id="capacity_gb" name="capacity_gb" type="number" min={1} step="1" defaultValue={10} required />
              <p className="hint mt-1">Backblaze B2 gives 10 GB free with no card. Cloudflare R2 also gives 10 GB free but asks for a card first.</p>
            </div>
            <div>
              <label className="label" htmlFor="priority">Priority (lower first)</label>
              <input className="input" id="priority" name="priority" type="number" min={0} max={1000} defaultValue={100} />
            </div>
            <div>
              <label className="label" htmlFor="access_key_id">Access key ID</label>
              <input className="input font-mono" id="access_key_id" name="access_key_id" required autoComplete="off" />
            </div>
            <div>
              <label className="label" htmlFor="secret_access_key">Secret access key</label>
              <input className="input font-mono" id="secret_access_key" name="secret_access_key" type="password" required autoComplete="off" />
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <button className="btn">Connect and test</button>
              <p className="hint">The credentials are encrypted and never shown again. The target is kept only if the test succeeds.</p>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
