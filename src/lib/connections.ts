import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runSystemCheck } from "./system-check";
import type { Check } from "./system-check-core";
import { aiRows, fromCheck, type ConnRow } from "./connections-core";

type Brand = { id: string; name: string; created_by: string; timezone?: string | null };

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;

// Whether the storage's daily download allowance is used up right now: one
// one-byte read of a small file (Backblaze answers 403 "cap exceeded").
async function downloadsBlocked(admin: SupabaseClient, brandId: string, targetIds: string[]): Promise<boolean | null> {
  if (targetIds.length === 0) return null;
  const { data } = await admin.from("media_assets").select("id").eq("brand_id", brandId).in("storage_target_id", targetIds).eq("kind", "image").limit(1);
  const id = (data ?? [])[0]?.id as string | undefined;
  if (!id) return null;
  const { signedAssetUrl } = await import("./storage/fetch");
  const { isStorageCapError } = await import("./media/pictures");
  const url = await signedAssetUrl(admin, id, 300).catch(() => null);
  if (!url) return null;
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 403) return isStorageCapError(await res.text());
    return false;
  } catch {
    return null;
  }
}

const CLOUD_FILES = ["render.yml", "worker.yml", "publish.yml", "evergreen.yml", "local-writer.yml"];

export async function readConnections(admin: SupabaseClient, brand: Brand): Promise<ConnRow[]> {
  // GitHub is asked about the cloud workers while the system check runs.
  const cloudP = import("./worker-dispatch").then(({ workflowStatus }) => Promise.all(CLOUD_FILES.map((f) => workflowStatus(f).catch(() => null))));
  cloudP.catch(() => undefined);
  const report = await runSystemCheck(admin, brand);
  const check = new Map<string, Check>(report.checks.map((c) => [c.id, c]));
  const rows: ConnRow[] = [];
  const fromSystem = (id: string, group: ConnRow["group"], purpose: string, opts: { name?: string; optional?: boolean } = {}) => {
    const c = check.get(id);
    if (!c) return;
    rows.push({ key: id, group, name: opts.name ?? c.label, purpose, state: fromCheck(c.state, opts.optional), detail: c.detail, fix: c.fix, href: c.href });
  };

  // ------------------------------------------------------------ channels
  fromSystem("youtube", "channels", "Videos and long videos", { name: "YouTube" });
  fromSystem("meta", "channels", "Reels, carousels and Stories", { name: "Facebook and Instagram" });
  fromSystem("linkedin", "channels", "Posts on LinkedIn", { name: "LinkedIn", optional: true });

  // ------------------------------------------------------------ storage
  const { loadTargets, usageByTarget } = await import("./storage");
  const { isArchiveProvider, isS3Provider, KIND_TEXT } = await import("./storage/terabox-core");
  const targets = await loadTargets(admin, brand.id).catch(() => []);
  const used = await usageByTarget(admin, brand.id).catch(() => new Map<string, number>());
  const LABEL: Record<string, string> = { backblaze_b2: "Backblaze B2", cloudflare_r2: "Cloudflare R2", s3_compatible: "S3-compatible", google_drive: "Google Drive", box: "Box" };
  const main = targets.filter((t) => !isArchiveProvider(t.provider));
  const firstForVideos = main.find((t) => t.enabled && isS3Provider(t.provider) && Number(t.capacity_bytes) > (used.get(t.id) ?? 0));
  for (const t of main) {
    const u = used.get(t.id) ?? 0;
    const cap = Number(t.capacity_bytes);
    const share = cap > 0 ? u / cap : 0;
    const role = t.id === firstForVideos?.id ? " New videos are saved here." : isS3Provider(t.provider) ? "" : " Holds your uploads (not new videos).";
    rows.push({
      key: `storage:${t.id}`,
      group: "storage",
      name: `${t.name} (${LABEL[t.provider] ?? t.provider})`,
      purpose: "Keeps the app's files",
      state: !t.enabled ? "off" : share >= 0.95 ? "needs" : share >= 0.8 ? "warn" : "ok",
      detail: `${t.enabled ? "" : "Paused. "}${gb(u)} of ${gb(cap)} used (${Math.round(share * 100)}%).${role}`,
      fix: share >= 0.8 ? "Storage → Free up space, or add more storage." : undefined,
      href: share >= 0.8 ? "/storage#free-up" : "/storage",
    });
  }
  if (main.length === 0) fromSystem("storage", "storage", "Keeps the app's files", { name: "Built-in storage" });

  // The free daily download allowance (Backblaze B2: 1 GB a day).
  const b2 = main.filter((t) => t.enabled && t.provider === "backblaze_b2").map((t) => t.id);
  if (b2.length > 0) {
    const blocked = await downloadsBlocked(admin, brand.id, b2);
    const { STORAGE_CAP_NOTE } = await import("./media/pictures");
    const { STORAGE_WAIT_NOTE } = await import("./social/publish");
    const [{ count: videosWaiting }, { count: postsWaiting }] = await Promise.all([
      admin.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("render_status", "voiced").like("render_error", `${STORAGE_CAP_NOTE.slice(0, 40)}%`),
      admin.from("publish_jobs").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("status", "queued").like("error", `${STORAGE_WAIT_NOTE.slice(0, 40)}%`),
    ]);
    const waiting = [(videosWaiting ?? 0) > 0 ? `${videosWaiting} video(s) wait to be made` : "", (postsWaiting ?? 0) > 0 ? `${postsWaiting} channel post(s) wait to go out` : ""].filter(Boolean).join("; ");
    rows.push({
      key: "downloads",
      group: "storage",
      name: "Backblaze daily download allowance",
      purpose: "Reading files to make and publish videos",
      state: blocked ? "needs" : waiting ? "warn" : blocked === null ? "warn" : "ok",
      detail: blocked
        ? `Used up for today (the free plan allows 1 GB of downloads a day). It renews at midnight UTC (5:30 am in India); everything waiting continues by itself then.${waiting ? ` ${waiting}.` : ""}`
        : blocked === null
          ? "Could not be checked just now."
          : `Available.${waiting ? ` ${waiting}.` : ""}`,
      fix: blocked || waiting ? "Backblaze → Caps & Alerts: add a card and raise the daily download cap (downloads up to three times what you store each month are free), or connect Cloudflare R2, which has no download limit." : undefined,
      href: "/storage",
    });
  }

  // The TeraBox archive (published videos).
  const archive = targets.find((t) => isArchiveProvider(t.provider));
  if (archive) {
    const { readArchiveHealth } = await import("./storage/archive");
    const h = await readArchiveHealth(admin, brand.id).catch(() => null);
    rows.push({
      key: "terabox",
      group: "storage",
      name: "TeraBox archive",
      purpose: "Keeps published videos",
      state: h?.state === "broken" ? "needs" : h?.state === "ok" ? "ok" : "warn",
      detail: h?.state === "broken" && h.kind ? `${KIND_TEXT[h.kind].title}. ${h.message ?? ""}`.trim() : `${gb(used.get(archive.id) ?? 0)} of published videos kept there. Checked once a day.`,
      fix: h?.state === "broken" && h.kind ? KIND_TEXT[h.kind].fix : undefined,
      href: "/storage#terabox",
    });
  } else {
    const probe = await admin.from("storage_targets").select("id").eq("provider", "terabox").limit(1);
    const needsUpdate = Boolean(probe.error && /enum/i.test(probe.error.message));
    rows.push({
      key: "terabox",
      group: "storage",
      name: "TeraBox archive",
      purpose: "Keeps published videos",
      state: "connect",
      detail: needsUpdate ? "Waiting for you to connect it. The database needs one update first." : "Waiting for you to connect it.",
      fix: needsUpdate
        ? "1. Supabase → SQL Editor → run: alter type public.storage_provider add value if not exists 'terabox';  2. Storage → TeraBox archive → paste your TeraBox login (the “ndus” value) → Connect."
        : "Storage → TeraBox archive → paste your TeraBox login (the “ndus” value) → Connect.",
      href: "/storage#terabox",
    });
  }
  // Storage you chose (or were advised) to connect.
  const has = (p: string) => targets.some((t) => t.provider === p);
  if (!has("cloudflare_r2"))
    rows.push({ key: "r2", group: "storage", name: "Cloudflare R2", purpose: "More room for videos, with no download limit", state: "connect", detail: "Not connected yet. 10 GB free (it asks for a card); downloads are never limited or charged, so publishing never waits for Backblaze's daily allowance.", fix: "Storage → Connect a storage account → Provider: Cloudflare R2 (the steps are on that page).", href: "/storage" });
  const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://<your-app-address>")).replace(/\/$/, "");
  if (!has("google_drive"))
    rows.push({
      key: "drive",
      group: "storage",
      name: "Google Drive",
      purpose: "Room for your own uploads",
      state: "connect",
      detail: "Not connected yet. 15 GB free (shared with Gmail and Google Photos). It holds your uploads; new videos stay in Backblaze or R2. It uses the same Google app as YouTube.",
      fix: `1. Google Cloud console (the project used for YouTube) → APIs & Services → Library → enable “Google Drive API”. 2. Credentials → your OAuth client → Authorized redirect URIs → add ${appUrl}/api/google/callback → Save. 3. Storage → Google Drive → Connect Google Drive, and allow access.`,
      href: "/storage",
    });
  if (!has("box")) {
    const boxKeys = Boolean(process.env.BOX_CLIENT_ID && process.env.BOX_CLIENT_SECRET);
    rows.push({
      key: "box",
      group: "storage",
      name: "Box",
      purpose: "Room for your own uploads",
      state: "connect",
      detail: boxKeys
        ? "Not connected yet. 10 GB free, no card. It holds your uploads; new videos stay in Backblaze or R2."
        : "Not connected yet. 10 GB free, no card. The app first needs its own Box keys (one-time), then you connect your account.",
      fix: boxKeys
        ? "Storage → Box → Connect Box."
        : `1. developer.box.com → My Apps → Create New App → Custom App → User Authentication (OAuth 2.0), name it “Social Media”. 2. Configuration → Redirect URI: ${appUrl}/api/box/callback; Application Scopes: “Read and write all files and folders” → Save Changes. 3. Copy the Client ID and Client Secret → Vercel → the project → Settings → Environment Variables → add BOX_CLIENT_ID and BOX_CLIENT_SECRET (Production) → Redeploy. 4. Storage → Box → Connect Box.`,
      href: "/storage",
    });
  }

  // ------------------------------------------------------------ AI
  const { PROVIDER_PRESETS } = await import("./ai/presets");
  const { data: providers } = await admin.from("ai_providers").select("name, base_url, enabled, secret_id, last_status, last_error").eq("owner_id", brand.created_by);
  rows.push(
    ...aiRows(
      PROVIDER_PRESETS,
      ((providers ?? []) as { name: string; base_url: string; enabled: boolean; secret_id: string | null; last_status: string | null; last_error: string | null }[]).map((p) => ({ ...p, has_key: Boolean(p.secret_id) })),
    ),
  );

  // ------------------------------------------------------------ pictures, voice, alerts
  const { WORKER_CAPABILITIES_ACTION } = await import("./owner-todos-core");
  const { data: caps } = await admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", WORKER_CAPABILITIES_ACTION).order("id", { ascending: false }).limit(1);
  const cap = ((caps ?? [])[0] as { details?: { stockVideoKey?: boolean; aiPictures?: boolean } } | undefined)?.details ?? null;
  const stockKey = Boolean(process.env.PIXABAY_API_KEY || process.env.PEXELS_API_KEY || process.env.COVERR_API_KEY) || cap?.stockVideoKey === true;
  rows.push({ key: "stock", group: "media", name: "Stock clips and photos (Pexels, Pixabay, Coverr)", purpose: "Real footage in videos", state: stockKey ? "ok" : cap ? "needs" : "warn", detail: stockKey ? "A key is set on the video worker." : cap ? "No key on the video worker: videos use pictures and boards only." : "Not reported by the video worker yet.", fix: stockKey ? undefined : "See To-do → stock video key.", href: "/todo" });
  if (cap?.aiPictures) rows.push({ key: "ai_pictures", group: "media", name: "AI pictures", purpose: "Pictures drawn for scenes without footage", state: "ok", detail: "Available on the video worker (a free daily allowance).", href: "/todo" });
  fromSystem("voice", "media", "Reads the scripts", { name: "Voice" });
  fromSystem("own_voice", "media", "Posts read in your own voice", { name: "Your own voice", optional: true });
  const { activeSubscriptions, PUSH_SUB_ACTION } = await import("./push-core");
  const { data: subs } = await admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", PUSH_SUB_ACTION).order("id", { ascending: false }).limit(200);
  const devices = activeSubscriptions((subs ?? []) as { details: unknown }[]).length;
  rows.push({
    key: "push",
    group: "media",
    name: "Alerts on your devices",
    purpose: "A notification when something needs you",
    state: devices > 0 ? "ok" : "connect",
    detail: devices > 0 ? `${devices} device${devices === 1 ? "" : "s"} get alerts.` : "No device gets alerts yet, so nothing appears on your phone or the app's icon.",
    fix: devices > 0 ? undefined : "Open the installed app → Notifications → Turn on alerts → Send a test alert.",
    href: "/notifications",
  });

  // ------------------------------------------------------------ runs by itself
  fromSystem("timer", "auto", "Starts the work every 10 minutes (Supabase)", { name: "Database timer" });
  // The cloud workers (GitHub Actions), each with its latest run as GitHub reports it.
  const { readWritingMode } = await import("./content/batch");
  const writing = await readWritingMode(admin, brand.id).catch(() => null);
  const { ago } = await import("./system-check-core");
  const CLOUD: { file: string; name: string; purpose: string; on?: boolean; manual?: boolean }[] = [
    { file: "render.yml", name: "Cloud video worker", purpose: "Records voices, makes videos, covers and slide images (GitHub Actions: started by the app and the database timer only when there is work)" },
    { file: "worker.yml", name: "Cloud content worker", purpose: "Writes, checks and plans posts by hand if ever needed; the database timer does this every 10 minutes (GitHub Actions, no schedule)", manual: true },
    { file: "publish.yml", name: "Cloud publisher", purpose: "Sends due posts by hand if ever needed; the database timer does this every 10 minutes, and Vercel once a day (GitHub Actions, no schedule)", manual: true },
    { file: "evergreen.yml", name: "Cloud evergreen writer", purpose: "Tops up the reserve of timeless posts by hand if ever needed; the database timer does it on Mondays and Thursdays (GitHub Actions, no schedule)", manual: true },
    { file: "local-writer.yml", name: "Cloud open-model writer", purpose: "Writes posts with a free open model, no key needed (GitHub Actions, started each night by the app while switched on)", on: writing?.worker === true },
  ];
  const allStatuses = await cloudP.catch(() => CLOUD_FILES.map(() => null));
  const statuses = CLOUD.map((w) => (w.on === false ? null : allStatuses[CLOUD_FILES.indexOf(w.file)] ?? null));
  CLOUD.forEach((w, i) => {
    if (w.on === false) return;
    const st = statuses[i];
    const base = { key: `cloud:${w.file}`, group: "auto" as const, name: w.name, purpose: w.purpose, href: "/system-check" };
    if (!st || !st.configured) {
      rows.push({ ...base, state: "warn", detail: "The app cannot ask GitHub about it (no GitHub token set), so it cannot be checked here.", fix: "Add a GitHub token as GITHUB_DISPATCH_TOKEN in Vercel, then redeploy." });
      return;
    }
    if (!st.reachable) {
      rows.push({ ...base, state: "needs", detail: `GitHub did not answer the app: ${st.reason ?? "unknown reason"}.`, fix: "Create a new fine-grained GitHub token with “Actions: Read and write” for this repository and update GITHUB_DISPATCH_TOKEN in Vercel, then redeploy." });
      return;
    }
    const run = st.lastRun;
    if (!run) {
      rows.push({ ...base, state: w.manual ? "ok" : "warn", detail: w.manual ? "Not needed so far: it runs only when started by hand." : "Has not run yet." });
      return;
    }
    const failed = run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "startup_failure";
    const ended = run.conclusion ?? (run.state === "in_progress" ? "running now" : run.state);
    // A by-hand-only worker's failed run leaves nothing undone: the database
    // timer does its work. It is mentioned, not flagged.
    const flagged = failed && !w.manual;
    rows.push({
      ...base,
      state: flagged ? "needs" : "ok",
      detail: `Connected. Last run ${ago(run.at)}: ${ended === "success" ? "succeeded" : ended}.${failed && w.manual ? " It runs only when started by hand, and the database timer does its work, so nothing is missing." : ""}`,
      fix: flagged ? `GitHub → the repository → Actions → ${w.file} → open the failed run and read its message (or ask Claude to look).` : undefined,
    });
  });
  fromSystem("queue", "auto", "Posts waiting to be written and checked", { name: "Writing queue" });
  fromSystem("publish_jobs", "auto", "Posts waiting for their posting time", { name: "Publishing queue" });
  fromSystem("voice_engines", "auto", "The voices installed on the video worker", { name: "Voice engines" });
  fromSystem("backup", "auto", "Copies the database every night (GitHub Actions)", { name: "Nightly backup" });
  // Never set up yet: it waits for two GitHub secrets from you.
  const backupRow = rows.find((r) => r.key === "backup");
  if (backupRow && /no nightly database backup has been made yet/i.test(backupRow.detail)) {
    backupRow.state = "connect";
    backupRow.detail = "Not set up yet: it waits for two secrets in GitHub.";
    backupRow.fix = "GitHub → the repository → Settings → Secrets and variables → Actions → add SUPABASE_DB_URL (Supabase → Connect → Session pooler address with your database password) and BACKUP_PASSPHRASE (a long passphrase you keep in your password manager). The To-do page has the steps.";
    backupRow.href = "/todo#backup";
  }

  // ------------------------------------------------------------ set once
  fromSystem("database", "setup", "The app's data (Supabase)", { name: "Database" });
  fromSystem("password", "setup", "Lets the timers and workers in (Vercel and GitHub)", { name: "Worker password" });
  fromSystem("address", "setup", "Links in alerts and for the channels (Vercel)", { name: "App address" });
  // Things the app could use but that were never set up (LinkedIn, your own
  // voice, …) are not listed: only what is in use or waiting for you.
  return rows.filter((r) => r.state !== "optional");
}
