import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { testModel } from "./ai/gateway";
import { healthKey, modelHealth, type RecentCall } from "./ai/router";
import { visionModels } from "./ai/vision";
import { identityChecklist, parseIdentity } from "./brand-kit/identity";
import { formatInZone, parseSchedule, upcomingSlots } from "./content/posting-schedule";
import { lastBeat, readHeartbeats } from "./heartbeat";
import { azureConfigured } from "./media/azure-tts";
import { picturesCheck } from "./media/pictures";
import { readHealth } from "./social/health";
import { connectionNotice } from "./social/health-core";
import { videosWaitingForPictures } from "./media/video-queue";
import { readVoiceReport } from "./media/voice-report";
import { ownVoiceCheck, voiceChoiceCheck, voiceEnginesCheck } from "./media/voice-report-core";
import { waitingVoiceovers } from "./media/voice-queue";
import { isSystemMade } from "./media/system-media";
import { googleConfigured, instagramConfigured, linkedinConfigured, metaConfigured } from "./social/oauth";
import { ago, aiHistoryCheck, backupCheck, databaseCheck, MIGRATION_PROBES, timerCheck, type Check, type Proof, type SystemReport } from "./system-check-core";
import { migrationPresent } from "./migration-probe";
import { renderWorkerStatus } from "./worker-dispatch";
import { appBase } from "./worker-dispatch-core";

type Brand = { id: string; name: string; created_by: string; timezone?: string | null };

const BUILT_IN_STORAGE_BYTES = 1024 * 1024 * 1024;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function count(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count: n, error } = await query;
  return error ? 0 : (n ?? 0);
}

// Looks at every stage of the system for one brand and says, in plain words,
// what is working, what needs attention and what to do. It only reads, except
// in "deep" mode, where one tiny request is sent to an AI model to prove a
// model answers right now.
export async function runSystemCheck(admin: SupabaseClient, brand: Brand, opts: { deep?: boolean } = {}): Promise<SystemReport> {
  const now = new Date();
  const checks: Check[] = [];
  const add = (check: Check) => checks.push(check);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const items = () => admin.from("content_items").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id);

  // ---------------------------------------------------------------- 1. foundations
  const probes = await Promise.all(MIGRATION_PROBES.map(async (probe) => ({ file: probe.file, present: await migrationPresent(admin, probe) })));
  const missing = probes.filter((p) => !p.present).map((p) => p.file);
  add({ id: "database", stage: "foundations", label: "Database updates", ...databaseCheck(missing) });

  add(
    process.env.CRON_SECRET
      ? { id: "password", stage: "foundations", label: "Worker password", state: "ok", detail: "The worker password (CRON_SECRET) is set, so the timers and workers are allowed in and nobody else is." }
      : { id: "password", stage: "foundations", label: "Worker password", state: "problem", detail: "CRON_SECRET is not set in Vercel, so no timer or worker can call the app.", fix: "Vercel → project → Settings → Environment Variables → add CRON_SECRET, then redeploy." },
  );

  const { data: settings } = await admin.from("app_settings").select("app_url").maybeSingle();
  const address = (settings?.app_url as string | null) ?? appBase(process.env);
  add(
    address
      ? { id: "address", stage: "foundations", label: "App address", state: "ok", detail: `The app knows its own address: ${address}.`, href: "/settings" }
      : { id: "address", stage: "foundations", label: "App address", state: "attention", detail: "The app's own web address is not saved.", fix: "Settings → This app's web address → Save the address.", href: "/settings" },
  );

  const { data: sizes } = await admin.from("media_assets").select("size_bytes").eq("brand_id", brand.id).not("size_bytes", "is", null).limit(5000);
  const usedBytes = ((sizes ?? []) as { size_bytes: number }[]).reduce((sum, r) => sum + Number(r.size_bytes ?? 0), 0);
  const usedMb = Math.round(usedBytes / (1024 * 1024));
  const share = usedBytes / BUILT_IN_STORAGE_BYTES;
  // The main storage's room (the TeraBox archive is counted on its own below).
  const { loadTargets, usageByTarget } = await import("./storage");
  const { isArchiveProvider } = await import("./storage/terabox-core");
  const allTargets = await loadTargets(admin, brand.id).catch(() => []);
  const mainTargets = allTargets.filter((t) => t.enabled && !isArchiveProvider(t.provider));
  // Counted here, not in the database, so it works before the TeraBox update is applied.
  const targets = allTargets.filter((t) => !isArchiveProvider(t.provider)).length;
  const usage = mainTargets.length ? await usageByTarget(admin, brand.id).catch(() => new Map<string, number>()) : new Map<string, number>();
  const mainCap = mainTargets.reduce((sum, t) => sum + Number(t.capacity_bytes), 0);
  const mainUsed = mainTargets.reduce((sum, t) => sum + (usage.get(t.id) ?? 0), 0);
  const mainShare = mainCap > 0 ? mainUsed / mainCap : 0;
  const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;
  add(
    targets > 0
      ? mainShare >= 0.8
        ? { id: "storage", stage: "foundations", label: "File storage", state: mainShare >= 0.95 ? "problem" : "attention", detail: `${gb(mainUsed)} of ${gb(mainCap)} used (${Math.round(mainShare * 100)}%). When it is full, new videos cannot be saved.`, fix: "Storage → Free up space (earlier builds and rejected posts' videos), move published videos to the TeraBox archive, or add Cloudflare R2.", href: "/storage#free-up" }
        : { id: "storage", stage: "foundations", label: "File storage", state: "ok", detail: `${gb(mainUsed)} of ${gb(mainCap)} used (${Math.round(mainShare * 100)}%). ${plural(targets, "storage target")} connected.`, href: "/storage" }
      : share < 0.8
        ? { id: "storage", stage: "foundations", label: "File storage", state: "ok", detail: `${usedMb} MB of the built-in 1 GB is used. Extra storage is optional until this fills up.`, href: "/storage" }
        : { id: "storage", stage: "foundations", label: "File storage", state: "attention", detail: `${usedMb} MB of the built-in 1 GB is used.`, fix: "Add a free storage target (Cloudflare R2 or Backblaze B2, 10 GB each) under Storage, or delete videos you no longer need.", href: "/storage" },
  );

  // The TeraBox archive for published videos (unofficial connection): shown
  // once connected, with what stopped it and what to do.
  const archive = allTargets.find((t) => isArchiveProvider(t.provider));
  if (archive) {
    const { readArchiveHealth } = await import("./storage/archive");
    const { KIND_TEXT } = await import("./storage/terabox-core");
    const h = await readArchiveHealth(admin, brand.id).catch(() => null);
    const inArchive = usage.size ? (usage.get(archive.id) ?? 0) : (await usageByTarget(admin, brand.id).catch(() => new Map<string, number>())).get(archive.id) ?? 0;
    add(
      h?.state === "broken" && h.kind
        ? { id: "archive", stage: "foundations", label: "TeraBox archive", state: "problem", detail: `${KIND_TEXT[h.kind].title}${h.since ? ` (first seen ${ago(h.since)})` : ""}. ${h.message ?? ""} Videos already there are safe; new ones wait in the main storage.`.trim(), fix: KIND_TEXT[h.kind].fix, href: "/storage#terabox" }
        : h?.state === "ok"
          ? { id: "archive", stage: "foundations", label: "TeraBox archive", state: "ok", detail: `Working${h.lastOk ? `; last good check ${ago(h.lastOk)}` : ""}. ${gb(inArchive)} of published videos kept there.`, href: "/storage#terabox" }
          : { id: "archive", stage: "foundations", label: "TeraBox archive", state: "attention", detail: "Connected, not checked yet. It is checked once a day (the login, and one archived video played back).", fix: "Storage → TeraBox archive → Check the connection.", href: "/storage#terabox" },
    );
  }

  // ---------------------------------------------------------------- 2. brand brain
  const [{ data: constitution }, pillars, { data: kit }] = await Promise.all([
    admin.from("brand_documents").select("id").eq("brand_id", brand.id).eq("kind", "constitution").eq("status", "approved").limit(1),
    count(admin.from("content_pillars").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id)),
    admin.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
  ]);
  add(
    constitution?.[0]
      ? { id: "constitution", stage: "brand", label: "Brand Constitution", state: "ok", detail: "An approved Constitution is in place; every post is written against it.", href: "/brain" }
      : { id: "constitution", stage: "brand", label: "Brand Constitution", state: "attention", detail: "No Constitution has been approved yet, so the writer has only general guidance.", fix: "Brand Discovery → answer the questions → approve the proposed Constitution.", href: "/discovery" },
  );
  add(
    pillars > 0
      ? { id: "pillars", stage: "brand", label: "Content pillars", state: "ok", detail: `${plural(pillars, "pillar")} set. Posts and the monthly plan are spread across them.`, href: "/brain" }
      : { id: "pillars", stage: "brand", label: "Content pillars", state: "attention", detail: "No content pillars are set.", fix: "Brand Brain → add the topics you post about.", href: "/brain" },
  );
  const checklist = kit ? identityChecklist(parseIdentity((kit as { identity?: unknown }).identity), kit as { logo_asset_id?: string | null; watermark_asset_id?: string | null; tagline?: string | null; handle?: string | null }) : [];
  const kitMissing = checklist.filter((c) => !c.done).map((c) => c.label);
  add(
    !kit
      ? { id: "kit", stage: "brand", label: "Brand Kit", state: "attention", detail: "The Brand Kit has not been saved yet.", fix: "Brand Brain → Brand Kit → upload your logo and watermark, then press “Fill in the rest for me”.", href: "/brain/kit" }
      : kitMissing.length === 0
        ? { id: "kit", stage: "brand", label: "Brand Kit", state: "ok", detail: `All ${checklist.length} parts of the Brand Kit are complete, including the logo versions and the watermark.`, href: "/brain/kit" }
        : { id: "kit", stage: "brand", label: "Brand Kit", state: "attention", detail: `${checklist.length - kitMissing.length} of ${checklist.length} parts are complete. Missing: ${kitMissing.join(", ")}.`, fix: "Brand Brain → Brand Kit → “Fill in the rest for me” (it never changes what you wrote).", href: "/brain/kit" },
  );

  const { data: media } = await admin.from("media_assets").select("id, kind, description, tags").eq("brand_id", brand.id).in("kind", ["image", "video"]).limit(3000);
  const own = ((media ?? []) as { id: string; kind: string; description: string | null; tags: string[] | null }[]).filter((a) => !isSystemMade(a.tags));
  const undescribed = own.filter((a) => !a.description?.trim()).length;
  add(
    own.length === 0
      ? { id: "media", stage: "brand", label: "Your own photos and clips", state: "off", detail: "No photos or clips of your own are in the library, so videos use branded backgrounds. Uploading some makes posts more personal; each upload is described and tagged automatically.", href: "/brain/media" }
      : undescribed === 0
        ? { id: "media", stage: "brand", label: "Your own photos and clips", state: "ok", detail: `${plural(own.length, "photo or clip", "photos and clips")} in the library, all described, so the writer can pick the right one.`, href: "/brain/media" }
        : { id: "media", stage: "brand", label: "Your own photos and clips", state: "attention", detail: `${undescribed} of ${own.length} have no description, so they cannot be matched to posts.`, fix: "Brand Brain → Media library → “Describe and tag them all”.", href: "/brain/media" },
  );

  // ---------------------------------------------------------------- 3. AI models
  const { data: providers } = await admin.from("ai_providers").select("id, name, enabled, secret_id, priority, last_status, last_error").eq("owner_id", brand.created_by).order("priority", { ascending: true });
  const active = ((providers ?? []) as { id: string; name: string; enabled: boolean; secret_id: string | null; last_status: string | null; last_error: string | null }[]).filter((p) => p.enabled && p.secret_id);
  const { data: models } = active.length > 0 ? await admin.from("ai_models").select("id, provider_id, model_id, tier").in("provider_id", active.map((p) => p.id)).eq("enabled", true).limit(2000) : { data: [] };
  const modelRows = (models ?? []) as { id: string; provider_id: string; model_id: string; tier: string }[];
  const withModels = active.filter((p) => modelRows.some((m) => m.provider_id === p.id));
  add(
    modelRows.length === 0
      ? { id: "models", stage: "ai", label: "Models switched on", state: "problem", detail: "No AI model is switched on. Posts can still come from the ready-made library and your evergreen bank, but nothing new is researched or written.", fix: "AI Gateway → add a free provider (Groq, OpenRouter, NVIDIA, Google AI Studio) → paste its key → Sync models.", href: "/ai" }
      : withModels.length === 1
        ? { id: "models", stage: "ai", label: "Models switched on", state: "attention", detail: `${plural(modelRows.length, "model")} switched on, all from one provider (${withModels[0].name}). If that provider is down or its daily limit is reached, there is no spare.`, fix: "AI Gateway → add a second free provider so the work falls over to it.", href: "/ai" }
        : { id: "models", stage: "ai", label: "Models switched on", state: "ok", detail: `${plural(modelRows.length, "model")} switched on across ${withModels.length} providers (${withModels.map((p) => p.name).join(", ")}). When one fails, the next is tried.`, href: "/ai" },
  );

  const sight = await visionModels(brand.created_by);
  add(
    sight.on.length > 0
      ? { id: "vision", stage: "ai", label: "A model that can look at images", state: "ok", detail: `${plural(sight.on.length, "model")} can look at images (${sight.on.slice(0, 3).join("; ")}${sight.on.length > 3 ? "; …" : ""}). Uploads are described and tagged with it.`, href: "/ai" }
      : { id: "vision", stage: "ai", label: "A model that can look at images", state: "attention", detail: "No switched-on model can look at images, so uploads are tagged from their file names only.", fix: "AI Gateway → switch on a model with “vision” or “vl” in its name, or a Gemini, Llama 3.2 Vision or Pixtral model (free on NVIDIA, Groq, OpenRouter and Google AI Studio).", href: "/ai" },
  );

  const [okCalls, failedCalls, { data: lastOk }] = await Promise.all([
    count(admin.from("ai_calls").select("id", { head: true, count: "exact" }).eq("owner_id", brand.created_by).eq("status", "ok").gte("created_at", weekAgo)),
    count(admin.from("ai_calls").select("id", { head: true, count: "exact" }).eq("owner_id", brand.created_by).in("status", ["error", "rate_limited"]).gte("created_at", weekAgo)),
    admin.from("ai_calls").select("created_at").eq("owner_id", brand.created_by).eq("status", "ok").order("created_at", { ascending: false }).limit(1),
  ]);
  add({ id: "ai_history", stage: "ai", label: "Recent AI calls", ...aiHistoryCheck(okCalls, failedCalls, (lastOk?.[0]?.created_at as string | undefined) ?? null, modelRows.length > 0, now), href: "/ai" });

  // Which models have actually answered lately, so the owner can see what the
  // fall-over has learnt (the same knowledge decides which model is tried first).
  if (modelRows.length > 0) {
    const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
    const { data: recent } = await admin
      .from("ai_calls")
      .select("provider_id, model_id, status, latency_ms, error")
      .eq("owner_id", brand.created_by)
      .in("status", ["ok", "error", "rate_limited"])
      .gte("created_at", dayAgo)
      .order("created_at", { ascending: false })
      .limit(600);
    const health = modelHealth((recent ?? []) as RecentCall[]);
    const label = (m: { provider_id: string; model_id: string }) => m.model_id.split("/").pop() ?? m.model_id;
    const state = (m: { provider_id: string; model_id: string }) => health[healthKey(m.provider_id, m.model_id)];
    const answering = modelRows.filter((m) => state(m)?.lastOk);
    const failing = modelRows.filter((m) => state(m) && !state(m).lastOk && state(m).streak > 0);
    const untried = modelRows.length - answering.length - failing.length;
    const seconds = (ms: number | null) => (ms ? ` (${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s)` : "");
    const detail =
      `In the last 24 hours: ${answering.length} answered${answering.length > 0 ? `: ${answering.slice(0, 6).map((m) => `${label(m)}${seconds(state(m).okMs)}`).join(", ")}` : ""}. ` +
      `${failing.length} did not${failing.length > 0 ? `: ${failing.slice(0, 6).map((m) => `${label(m)}${state(m).timedOut ? " (too slow)" : ""}`).join(", ")}` : ""}. ${untried} not tried. ` +
      "Models that answered are tried first; ones that did not are kept as a last resort and come back by themselves when they work.";
    add(
      answering.length === 0 && failing.length > 0
        ? { id: "ai_health", stage: "ai", label: "Which models answer", state: "problem", detail, fix: "None of your models has answered lately. Add a second free provider that is fast and dependable (Groq or Google AI Studio: free, no card) in AI Gateway, then press “Test an AI model now”.", href: "/ai" }
        : answering.length < 2 && failing.length > 0
          ? { id: "ai_health", stage: "ai", label: "Which models answer", state: "attention", detail, fix: "Only one model is answering. Add another fast free provider (Groq or Google AI Studio: free, no card) in AI Gateway so there is a dependable spare.", href: "/ai" }
          : { id: "ai_health", stage: "ai", label: "Which models answer", state: answering.length > 0 ? "ok" : "off", detail, href: "/ai" },
    );
  }

  if (opts.deep && modelRows.length > 0) {
    // Strong models first, then the rest, in provider order; stop at the first answer.
    const order = [...modelRows].sort((a, b) => Number(b.tier === "strong") - Number(a.tier === "strong") || active.findIndex((p) => p.id === a.provider_id) - active.findIndex((p) => p.id === b.provider_id));
    const tried: string[] = [];
    let answered: { model: string; ms: number } | null = null;
    for (const model of order.slice(0, 4)) {
      try {
        const result = await testModel(model.id, brand.created_by);
        answered = { model: model.model_id, ms: result.latencyMs };
        break;
      } catch (error) {
        tried.push(`${model.model_id}: ${(error instanceof Error ? error.message : "failed").slice(0, 120)}`);
      }
    }
    add(
      answered
        ? { id: "ai_live", stage: "ai", label: "Live test just now", state: "ok", detail: `${answered.model} answered in ${(answered.ms / 1000).toFixed(1)} seconds${tried.length > 0 ? `, after ${plural(tried.length, "other model")} did not (the fall-over worked)` : ""}.`, href: "/ai" }
        : { id: "ai_live", stage: "ai", label: "Live test just now", state: "problem", detail: `None of the first ${tried.length} models answered. ${tried.join(" · ")}`, fix: "AI Gateway → press Test on each provider and replace any key that is refused.", href: "/ai" },
    );
  }

  // ---------------------------------------------------------------- 4. background work
  const beats = await readHeartbeats(admin);
  const timerBeat = [lastBeat(beats, "worker", "database timer"), lastBeat(beats, "publish", "database timer"), lastBeat(beats, "dispatch", "database timer")]
    .filter((b): b is NonNullable<typeof b> => b !== null)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  add({ id: "timer", stage: "background", label: "Database timer (when there is work, at least every 30 minutes)", ...timerCheck(timerBeat?.at ?? null, now) });

  // GitHub minutes: what the video worker and the other GitHub Actions runs
  // use this month, against the budget (free without limit while the
  // repository is public; limited once it is private).
  const { githubMinutes } = await import("./github-minutes");
  const minutes = await githubMinutes(admin, now).catch(() => null);
  if (minutes) {
    const parts = minutes.byWorkflow.slice(0, 3).map((w) => `${w.workflow} ${w.minutes}`).join(", ");
    const line = `${minutes.used} of ${minutes.budget} minutes used this month${minutes.reported ? `, about ${minutes.projected} by the month's end at this pace` : ""}${parts ? ` (${parts})` : ""}.`;
    add(
      !minutes.reported
        ? { id: "github_minutes", stage: "background", label: "GitHub minutes", state: "off", detail: "No GitHub run has reported its time this month yet. Each run of the video worker reports it when it ends." }
        : minutes.level === "ok"
          ? { id: "github_minutes", stage: "background", label: "GitHub minutes", state: "ok", detail: line }
          : {
              id: "github_minutes",
              stage: "background",
              label: "GitHub minutes",
              state: minutes.level === "over" ? "problem" : "attention",
              detail: `${line} On a private repository, video making stops when the month's minutes run out.`,
              fix: "Fewer re-made videos this month, long videos only when needed; or raise the budget (GITHUB_MINUTES_BUDGET in Vercel) if your GitHub plan has more minutes.",
            },
    );
  }

  const backup = await lastBackup();
  add({ id: "backup", stage: "background", label: "Nightly database backup", ...backupCheck(backup.at, backup.known, now) });

  const worker = await renderWorkerStatus();
  if (!worker.configured) {
    add({ id: "autostart", stage: "background", label: "Video and slide worker starts by itself", state: "attention", detail: "The app cannot start the video worker itself, so videos and slides wait for GitHub's timer (hours, not minutes).", fix: "Add a GitHub token as GITHUB_DISPATCH_TOKEN in Vercel (setup checklist, Step 3), then redeploy.", href: "/settings" });
  } else if (!worker.reachable) {
    add({ id: "autostart", stage: "background", label: "Video and slide worker starts by itself", state: "problem", detail: `GitHub did not accept the app's request. ${worker.reason}`, fix: "Create a new fine-grained token with “Actions: Read and write” for this repository and update GITHUB_DISPATCH_TOKEN in Vercel, then redeploy." });
  } else {
    const run = worker.lastRun;
    const ended = run?.conclusion ?? run?.state ?? "";
    const failed = run?.conclusion === "failure" || run?.conclusion === "timed_out";
    add({
      id: "autostart",
      stage: "background",
      label: "Video and slide worker starts by itself",
      state: failed ? "attention" : "ok",
      detail: run ? `GitHub accepts the app's token. The worker last ran ${ago(run.at, now)} and ${run.state === "completed" ? `ended with “${ended}”` : `is ${run.state.replace(/_/g, " ")}`}.` : "GitHub accepts the app's token. The worker has not run yet.",
      ...(failed ? { fix: "Open GitHub → Actions → video-renderer → the latest run to read why it failed. A post that failed also shows the reason on its own page." } : {}),
    });
  }

  const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
  const [waitingJobs, stuckJobs, { data: failedJobs }] = await Promise.all([
    count(admin.from("generation_jobs").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id).in("status", ["queued", "running", "waiting"])),
    count(admin.from("generation_jobs").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id).in("status", ["queued", "running"]).lt("updated_at", hourAgo)),
    admin.from("generation_jobs").select("last_error, updated_at").eq("brand_id", brand.id).eq("status", "failed").gte("updated_at", weekAgo).order("updated_at", { ascending: false }).limit(20),
  ]);
  const failedCount = failedJobs?.length ?? 0;
  add(
    stuckJobs > 0
      ? { id: "queue", stage: "background", label: "Writing queue", state: "attention", detail: `${plural(stuckJobs, "post")} has waited more than an hour to be written.`, fix: "Check the database timer above. To push the queue now: GitHub → Actions → content-worker → Run workflow.", href: "/content" }
      : failedCount > 0
        ? { id: "queue", stage: "background", label: "Writing queue", state: "attention", detail: `${plural(failedCount, "post")} could not be written in the last 7 days. Latest reason: ${String(failedJobs?.[0]?.last_error ?? "not recorded").slice(0, 200)}`, fix: "Open the post in Content and press Generate again, or let the ready-made library stand in.", href: "/content" }
        : { id: "queue", stage: "background", label: "Writing queue", state: "ok", detail: waitingJobs > 0 ? `${plural(waitingJobs, "post")} waiting to be written; none is stuck.` : "Nothing is waiting to be written, and nothing failed in the last 7 days.", href: "/content" },
  );

  // ---------------------------------------------------------------- 5. production
  const voicesWaiting = (await waitingVoiceovers(admin, 20)).length;
  add(
    azureConfigured()
      ? { id: "voice", stage: "production", label: "Voice", state: "ok", detail: `Azure voice is set up. If it is ever unreachable or over its free limit, the worker's built-in voice records the post instead.${voicesWaiting > 0 ? ` ${plural(voicesWaiting, "voiceover")} waiting for the worker now.` : ""}` }
      : { id: "voice", stage: "production", label: "Voice", state: "ok", detail: `The built-in voice is in use: free, open-source, recorded by the worker, with no account needed. Azure's voice (also free, with Indian-English and Hindi voices) is optional.${voicesWaiting > 0 ? ` ${plural(voicesWaiting, "voiceover")} waiting for the worker now.` : ""}` },
  );

  // The voices chosen in Settings, whether the worker's engines record, and
  // the optional setup for the owner's own voice.
  {
    const [{ data: voiceKit }, voiceReport] = await Promise.all([admin.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(), readVoiceReport(admin)]);
    const choices = parseIdentity((voiceKit as { identity?: unknown } | null)?.identity);
    add({ stage: "production", ...voiceChoiceCheck(choices, voiceReport) });
    add({ stage: "production", ...voiceEnginesCheck(voiceReport, now) });
    add({ stage: "production", ...ownVoiceCheck(choices, voiceReport) });
  }

  // The reserve that keeps the schedule full when no model answers.
  if (!missing.includes("0022_evergreen_bank.sql")) {
    const [banked, { data: newest }] = await Promise.all([
      count(admin.from("evergreen_posts").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id).is("used_content_id", null)),
      admin.from("evergreen_posts").select("title, source, created_at").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(1),
    ]);
    const latest = newest?.[0] as { title: string; source: string; created_at: string } | undefined;
    add(
      banked > 0
        ? { id: "reserve", stage: "production", label: "Reserve of ready posts", state: "ok", detail: `${plural(banked, "reviewed post")} in your evergreen bank${latest ? `; the newest, “${latest.title}”, was ${latest.source === "ai" ? "written by AI" : "added by you"} ${ago(latest.created_at, now)}` : ""}. The ready-made library stands behind it.`, href: "/brain/evergreen" }
        : { id: "reserve", stage: "production", label: "Reserve of ready posts", state: "ok", detail: "Your evergreen bank is empty for now; it is topped up on Mondays and Thursdays when an AI model answers. Until then the ready-made library covers any gap.", href: "/brain/evergreen" },
    );
  }

  const slidesReady = !missing.includes("0025_slide_images.sql");
  const [total, voiced, videosReady, videosWaiting, { data: videoFailures }, slideSets, slidesWaiting, { data: slideFailures }, approved, published] = await Promise.all([
    count(items()),
    count(items().not("voiceover_asset_id", "is", null)),
    count(items().eq("render_status", "ready")),
    count(items().in("render_status", ["voicing", "voiced", "rendering"])),
    admin.from("content_items").select("id, title, render_error, updated_at").eq("brand_id", brand.id).eq("render_status", "failed").order("updated_at", { ascending: false }).limit(10),
    slidesReady ? count(items().eq("slides_status", "ready")) : Promise.resolve(0),
    slidesReady ? count(items().in("slides_status", ["pending", "rendering"])) : Promise.resolve(0),
    slidesReady ? admin.from("content_items").select("id, title, slides_error, updated_at").eq("brand_id", brand.id).eq("slides_status", "failed").order("updated_at", { ascending: false }).limit(10) : Promise.resolve({ data: [] as { id: string; title: string; slides_error: string | null }[] }),
    count(items().in("status", ["approved", "published"])),
    count(items().eq("status", "published")),
  ]);
  const vFailed = (videoFailures ?? []) as { id: string; title: string; render_error: string | null }[];
  const sFailed = (slideFailures ?? []) as { id: string; title: string; slides_error: string | null }[];

  add(
    vFailed.length > 0
      ? { id: "videos", stage: "production", label: "Videos", state: "attention", detail: `${plural(videosReady, "video")} made; ${plural(vFailed.length, "post")} failed. Latest: “${vFailed[0].title}”: ${String(vFailed[0].render_error ?? "no reason recorded").slice(0, 200)}`, fix: "Open the post and press “Regenerate voiceover”; the video is rebuilt from it.", href: `/content/${vFailed[0].id}` }
      : videosReady > 0
        ? { id: "videos", stage: "production", label: "Videos", state: "ok", detail: `${plural(videosReady, "video")} made${videosWaiting > 0 ? `; ${videosWaiting} more being made now` : ""}. None failed.`, href: "/content" }
        : videosWaiting > 0
          ? { id: "videos", stage: "production", label: "Videos", state: "attention", detail: `${plural(videosWaiting, "video")} being made now; none has finished yet. A video usually arrives within a few minutes of its voiceover.`, fix: "Press “Check again” in a few minutes.", href: "/content" }
          : { id: "videos", stage: "production", label: "Videos", state: "attention", detail: "No video has been made on this system yet, so this part is unproven.", fix: "Press “Run the start-to-end test” at the top of this page.", href: "/system-check" },
  );
  // Pictures: videos waiting for the free allowance, or scenes built without one.
  {
    const [waitingForPictures, { data: recentVideos }] = await Promise.all([
      videosWaitingForPictures(admin, brand.id),
      admin.from("content_items").select("id, title, scene_plan").eq("brand_id", brand.id).eq("render_status", "ready").not("video_asset_id", "is", null).order("updated_at", { ascending: false }).limit(6),
    ]);
    const recent = ((recentVideos ?? []) as { id: string; title: string; scene_plan: unknown }[]).map((video) => ({ id: video.id, title: video.title, pictures: Array.isArray(video.scene_plan) ? (video.scene_plan as { picture?: unknown }[]).map((scene) => scene?.picture) : [] }));
    add({ stage: "production", ...picturesCheck({ waiting: waitingForPictures, recent }) });
  }
  add(
    !slidesReady
      ? { id: "slides", stage: "production", label: "Slide images", state: "problem", detail: "Slide images need a database update.", fix: "Run migration 0025_slide_images.sql in Supabase." }
      : sFailed.length > 0
        ? { id: "slides", stage: "production", label: "Slide images", state: "attention", detail: `${plural(slideSets, "set")} of slides drawn; ${plural(sFailed.length, "post")} failed. Latest: “${sFailed[0].title}”: ${String(sFailed[0].slides_error ?? "no reason recorded").slice(0, 200)}`, fix: "Open the post and press “Redraw the images”.", href: `/content/${sFailed[0].id}` }
        : slideSets > 0
          ? { id: "slides", stage: "production", label: "Slide images", state: "ok", detail: `${plural(slideSets, "set")} of slide images drawn${slidesWaiting > 0 ? `; ${slidesWaiting} more being drawn now` : ""}. None failed.`, href: "/content" }
          : slidesWaiting > 0
            ? { id: "slides", stage: "production", label: "Slide images", state: "attention", detail: `${plural(slidesWaiting, "set")} of slides being drawn now; none has finished yet.`, fix: "Press “Check again” in a few minutes.", href: "/content" }
            : { id: "slides", stage: "production", label: "Slide images", state: "attention", detail: "No set of slide images has been drawn on this system yet, so this part is unproven.", fix: "Press “Run the start-to-end test” at the top of this page.", href: "/system-check" },
  );

  // ---------------------------------------------------------------- 6. publishing
  const { data: scheduleRow } = missing.includes("0027_posting_schedule.sql") ? { data: null } : await admin.from("brands").select("posting_schedule").eq("id", brand.id).maybeSingle();
  const rawSchedule = (scheduleRow as { posting_schedule?: unknown } | null)?.posting_schedule ?? null;
  const schedule = parseSchedule(rawSchedule, brand.timezone ?? "Asia/Kolkata");
  const next = upcomingSlots(schedule, 2, now).map((at) => formatInZone(at, schedule.timezone)).join(" · ");
  add(
    rawSchedule
      ? { id: "schedule", stage: "publishing", label: "Posting schedule", state: "ok", detail: `Posting times are saved for ${schedule.timezone}. Next: ${next}.`, href: "/settings#posting" }
      : { id: "schedule", stage: "publishing", label: "Posting schedule", state: "attention", detail: `No posting schedule is saved, so the starting times for ${schedule.timezone} are used. Next: ${next}.`, fix: "Settings → Posting schedule → confirm the days and times → Save.", href: "/settings#posting" },
  );

  const { data: connections } = await admin.from("social_connections").select("id, platform, account_name, enabled").eq("brand_id", brand.id);
  const connected = ((connections ?? []) as { id: string; platform: string; account_name: string | null; enabled: boolean }[]).filter((c) => c.enabled);
  const youtube = connected.find((c) => c.platform === "youtube");
  // While the Google project is in "Testing", Google ends the sign-in after 7 days.
  const youtubeNotice = youtube ? connectionNotice((await readHealth(admin, [youtube.id])).get(youtube.id) ?? null, now, brand.timezone) : null;
  const meta = connected.filter((c) => c.platform === "facebook" || c.platform === "instagram");
  const linkedin = connected.find((c) => c.platform === "linkedin");
  const otherHealth = await readHealth(admin, [...meta, ...(linkedin ? [linkedin] : [])].map((c) => c.id));
  const metaEnded = meta.find((c) => connectionNotice(otherHealth.get(c.id) ?? null, now, brand.timezone, "facebook").tone === "ended");
  const linkedinNotice = linkedin ? connectionNotice(otherHealth.get(linkedin.id) ?? null, now, brand.timezone, "linkedin") : null;
  add(
    youtube && youtubeNotice?.tone === "ended"
      ? { id: "youtube", stage: "publishing", label: "YouTube", state: "problem", detail: `${youtube.account_name ? `${youtube.account_name}: ` : ""}${youtubeNotice.text}`, fix: "Channels → Connect again. It takes a few seconds; posts that could not go out can then be retried from their pages.", href: "/publish" }
      : youtube && youtubeNotice?.tone === "soon"
        ? { id: "youtube", stage: "publishing", label: "YouTube", state: "attention", detail: `Connected${youtube.account_name ? ` to ${youtube.account_name}` : ""}. ${youtubeNotice.text}`, fix: "Channels → Connect again.", href: "/publish" }
        : youtube
          ? { id: "youtube", stage: "publishing", label: "YouTube", state: "ok", detail: `Connected${youtube.account_name ? ` to ${youtube.account_name}` : ""}. Approved, scheduled videos are uploaded at their time.${youtubeNotice?.text ? ` ${youtubeNotice.text}` : ""}`, href: "/publish" }
      : googleConfigured()
        ? { id: "youtube", stage: "publishing", label: "YouTube", state: "attention", detail: "The Google keys are in place but no channel is connected.", fix: "Channels → Connect YouTube. If Google answers “Access blocked: … has not completed the Google verification process”, add your Google account under Google Cloud → Google Auth Platform → Audience → Test users, then connect again.", href: "/publish" }
        : { id: "youtube", stage: "publishing", label: "YouTube", state: "off", detail: "Auto-publishing to YouTube is not set up. Until it is, download each post's kit from the post's page and upload it yourself.", fix: "Optional: setup checklist, Part B3.", href: "/publish" },
  );
  add(
    metaEnded
      ? { id: "meta", stage: "publishing", label: "Facebook and Instagram", state: "problem", detail: connectionNotice(otherHealth.get(metaEnded.id) ?? null, now, brand.timezone, "facebook").text, fix: "Channels → Connect again.", href: "/publish" }
      : meta.length > 0
      ? { id: "meta", stage: "publishing", label: "Facebook and Instagram", state: "ok", detail: `Connected: ${meta.map((c) => `${c.platform}${c.account_name ? ` (${c.account_name})` : ""}`).join(", ")}. Videos go out as Reels and carousels as their slide images.`, href: "/publish" }
      : metaConfigured() || instagramConfigured()
        ? { id: "meta", stage: "publishing", label: "Facebook and Instagram", state: "attention", detail: "The Meta keys are in place but no Page or Instagram account is connected.", fix: instagramConfigured() ? "Channels → Connect Instagram, and Connect Facebook Page." : "Channels → Connect Facebook + Instagram.", href: "/publish" }
        : { id: "meta", stage: "publishing", label: "Facebook and Instagram", state: "off", detail: "Auto-publishing to Facebook and Instagram is not set up. Until it is, download each post's kit from the post's page and post it yourself.", fix: "Optional: setup checklist, Part B4.", href: "/publish" },
  );
  add(
    linkedin && linkedinNotice?.tone === "ended"
      ? { id: "linkedin", stage: "publishing", label: "LinkedIn", state: "problem", detail: `${linkedin.account_name ? `${linkedin.account_name}: ` : ""}${linkedinNotice.text}`, fix: "Channels → Connect again. Posts that could not go out can then be retried from their pages.", href: "/publish" }
      : linkedin && linkedinNotice?.tone === "soon"
        ? { id: "linkedin", stage: "publishing", label: "LinkedIn", state: "attention", detail: `Connected${linkedin.account_name ? ` to ${linkedin.account_name}` : ""}. ${linkedinNotice.text}`, fix: "Channels → Connect again.", href: "/publish" }
        : linkedin
          ? { id: "linkedin", stage: "publishing", label: "LinkedIn", state: "ok", detail: `Connected${linkedin.account_name ? ` to ${linkedin.account_name}` : ""}. Videos and carousels go out on your own profile.${linkedinNotice?.text ? ` ${linkedinNotice.text}` : ""}`, href: "/publish" }
          : linkedinConfigured()
            ? { id: "linkedin", stage: "publishing", label: "LinkedIn", state: "attention", detail: missing.includes("0029_linkedin.sql") ? "The LinkedIn keys are in place, but the database update 0029_linkedin.sql has not been run yet." : "The LinkedIn keys are in place but no profile is connected.", fix: missing.includes("0029_linkedin.sql") ? "Supabase → SQL Editor → run supabase/migrations/0029_linkedin.sql, then Channels → Connect LinkedIn." : "Channels → Connect LinkedIn.", href: "/publish" }
            : { id: "linkedin", stage: "publishing", label: "LinkedIn", state: "off", detail: "Auto-publishing to LinkedIn is not set up. Until it is, download each post's kit from the post's page and post it yourself.", fix: "Optional: setup checklist, Part B8.", href: "/publish" },
  );

  const jobs = () => admin.from("publish_jobs").select("id", { head: true, count: "exact" }).eq("brand_id", brand.id);
  const publishReady = !missing.includes("0020_social_publishing.sql");
  const [queued, sent, { data: failedPosts }, { data: nextJob }] = publishReady
    ? await Promise.all([
        count(jobs().eq("status", "queued")),
        count(jobs().eq("status", "published")),
        admin.from("publish_jobs").select("platform, error, updated_at").eq("brand_id", brand.id).eq("status", "failed").gte("updated_at", weekAgo).order("updated_at", { ascending: false }).limit(10),
        admin.from("publish_jobs").select("scheduled_at, platform").eq("brand_id", brand.id).eq("status", "queued").order("scheduled_at", { ascending: true }).limit(1),
      ])
    : [0, 0, { data: [] }, { data: [] }];
  const pFailed = (failedPosts ?? []) as { platform: string; error: string | null }[];
  if (connected.length > 0 || queued + sent + pFailed.length > 0) {
    add(
      pFailed.length > 0
        ? { id: "publish_jobs", stage: "publishing", label: "Publishing queue", state: "attention", detail: `${plural(pFailed.length, "post")} could not be published in the last 7 days. Latest (${pFailed[0].platform}): ${String(pFailed[0].error ?? "no reason recorded").slice(0, 200)}`, fix: "Channels → reconnect the account if its sign-in expired, then press Retry on the post.", href: "/publish" }
        : { id: "publish_jobs", stage: "publishing", label: "Publishing queue", state: "ok", detail: `${plural(sent, "post")} published automatically; ${queued} waiting for ${queued === 1 ? "its" : "their"} time${nextJob?.[0] ? ` (next: ${formatInZone(new Date(nextJob[0].scheduled_at as string), schedule.timezone)} on ${nextJob[0].platform})` : ""}.`, href: "/publish" },
    );
  }

  // ---------------------------------------------------------------- the chain
  const proofs: Proof[] = [
    { label: "A post was written", done: total > 0, detail: total > 0 ? `${plural(total, "post")} in Posts.` : "Nothing has been written yet.", href: "/content" },
    { label: "A voiceover was recorded", done: voiced > 0, detail: voiced > 0 ? `${plural(voiced, "post")} with a voiceover.` : "No voiceover yet.", href: "/content" },
    { label: "A video was built", done: videosReady > 0, detail: videosReady > 0 ? `${plural(videosReady, "video")} ready.` : videosWaiting > 0 ? `${videosWaiting} being built now.` : "No video yet.", href: "/content" },
    { label: "Slide images were drawn", done: slideSets > 0, detail: slideSets > 0 ? `${plural(slideSets, "set")} ready.` : slidesWaiting > 0 ? `${slidesWaiting} being drawn now.` : "No slide images yet.", href: "/content" },
    { label: "You approved a post", done: approved > 0, detail: approved > 0 ? `${plural(approved, "post")} approved.` : "This step is yours: open a post in Posts and press Approve.", href: "/content" },
    { label: "A post was published", done: published > 0 || sent > 0, detail: published > 0 || sent > 0 ? `${plural(Math.max(published, sent), "post")} published.` : connected.length > 0 ? "Approve a post and give it a time; it goes out by itself." : "No account is connected, so each post's kit is downloaded from its page and posted by hand.", href: "/content" },
  ];

  return { brand: brand.name, ranAt: now.toISOString(), checks, proofs };
}

// When the last nightly backup was saved, asked of GitHub. With the app's
// GitHub token (Actions: read), the last successful run of the backup
// workflow says so, whether the repository is public or private. Without a
// token, the "backup" branch is read, which works only while it is public.
export async function lastBackup(): Promise<{ at: string | null; known: boolean }> {
  const repo = process.env.GITHUB_REPO?.trim() || (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}` : "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return { at: null, known: false };
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "creator-engine", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  if (token) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/db-backup.yml/runs?status=success&per_page=1`, { headers, signal: AbortSignal.timeout(8_000) });
      if (res.ok) {
        const data = (await res.json()) as { workflow_runs?: { updated_at?: string }[] };
        return { at: data.workflow_runs?.[0]?.updated_at ?? null, known: true };
      }
    } catch {
      // Falls back to the branch below.
    }
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/branches/backup`, { headers, signal: AbortSignal.timeout(8_000) });
    // Without a token, a private repository also answers 404: unknown, not "no backup".
    if (res.status === 404) return token ? { at: null, known: true } : { at: null, known: false };
    if (!res.ok) return { at: null, known: false };
    const data = (await res.json()) as { commit?: { commit?: { committer?: { date?: string } } } };
    return { at: data.commit?.commit?.committer?.date ?? null, known: true };
  } catch {
    return { at: null, known: false };
  }
}
