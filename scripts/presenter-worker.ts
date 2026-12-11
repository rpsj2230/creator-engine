#!/usr/bin/env -S npx tsx
/**
 * The owner as presenter, on GitHub's free runners (.github/workflows/presenter.yml).
 *
 * Each job of the workflow runs this script. It takes one piece of work after
 * another from the app (/api/render/presenter-claim) until its time is up:
 *
 *   - a lip-sync part: a few hundred frames of one video's lip-sync
 *     (scripts/presenter/presenter.py lipsync), uploaded and reported to
 *     /api/render/presenter-part-complete. Several jobs share a long video;
 *     when the last part is in, the app starts the render worker, which lays
 *     the parts on (scripts/render-worker.ts).
 *   - a look: one of the owner's clips prepared once (presenter.py prepare):
 *     the 9:16 look, the 16:9 close-up for long videos, and for covers one
 *     calm frame whole and the owner cut out of it, uploaded and reported to
 *     /api/render/presenter-complete.
 *   - a photo: one of the owner's photos prepared once for covers
 *     (presenter.py photo): turned upright and cut out, uploaded and reported
 *     to /api/render/presenter-complete.
 *
 * The owner's likeness: clips, photos, looks and the voice are downloaded
 * into this run's own temporary folder (looks and the voice are reused
 * between parts of the same video; a clip or photo is removed after its job)
 * and removed when the run ends, also when it is stopped.
 * Nothing is kept in GitHub's caches or artifacts, and the log shows counts,
 * times and the first 8 characters of ids only.
 *
 * Env: APP_URL, CRON_SECRET, PRESENTER_ROOT (set up by scripts/presenter/setup.sh),
 * PRESENTER_RUN_MINUTES (no new work after this, default 235),
 * PRESENTER_STOP_MINUTES (a step still running is stopped, default 300).
 */
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PresenterLookJob, PresenterPartJob, PresenterPhotoJob, RenderOutputTarget } from "../src/lib/media/render-job";

const APP_URL = (process.env.APP_URL ?? "").replace(/\/$/, "");
const SECRET = process.env.CRON_SECRET ?? "";
const auth = { Authorization: `Bearer ${SECRET}` };
const PRESENTER_ROOT = process.env.PRESENTER_ROOT ?? "";
const PRESENTER_DIR = join(dirname(fileURLToPath(import.meta.url)), "presenter");
const PYTHON = join(PRESENTER_ROOT, "venv-lipsync", "bin", "python");

const RUN_STARTED = Date.now();
const minutes = (name: string, fallback: number) => (Number(process.env[name] ?? "") || fallback) * 60_000;
const NEW_WORK_UNTIL = RUN_STARTED + minutes("PRESENTER_RUN_MINUTES", 235);
const STOP_AT = RUN_STARTED + minutes("PRESENTER_STOP_MINUTES", 300);
// About what each piece takes on a 4-core runner (measured 9 December 2026):
// a part of up to 900 frames about 45 to 50 minutes; a look about 70; a
// photo a minute or two (claimed only after the looks, with the same margin).
const PART_NEEDS_MS = 60 * 60_000;
const LOOK_NEEDS_MS = 85 * 60_000;

// This run's folder for the owner's files, removed however the run ends.
const RUN_DIR = mkdtempSync(join(tmpdir(), "presenter-"));
const kept = new Map<string, string>();
let cleaned = false;
function cleanUp(): void {
  if (cleaned) return;
  cleaned = true;
  rmSync(RUN_DIR, { recursive: true, force: true });
}
process.on("exit", cleanUp);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    cleanUp();
    process.exit(130);
  });
}

const short = (id: string) => id.slice(0, 8);
const lipsyncReady = () => Boolean(PRESENTER_ROOT) && existsSync(join(PRESENTER_ROOT, ".ready-lipsync"));

function die(message: string): never {
  console.error(message);
  cleanUp();
  process.exit(1);
}

async function post(pathname: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${APP_URL}${pathname}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// A download the storage refused to keep today's allowance for the posts due:
// the work waits for tomorrow without using up a try.
class BudgetRefusal extends Error {}

// The app answers with a short-lived signed link to the file in storage,
// followed here without the app's secret. Counted as background reading, which
// the app refuses when today's scheduled posts need the rest of the allowance.
async function fetchAsset(id: string, dest: string): Promise<void> {
  let res = await fetch(`${APP_URL}/api/render/asset/${id}?for=background`, { headers: auth, redirect: "manual" });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) res = await fetch(location);
  if (!res.ok) {
    const said = (await res.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    if (res.status === 503 && /download budget/i.test(said)) throw new BudgetRefusal(said);
    throw new Error(`asset ${short(id)}: HTTP ${res.status} ${said}`.trim());
  }
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

// A look or voice used by several parts is downloaded once per run.
async function keptAsset(id: string, ext: string): Promise<string> {
  const known = kept.get(id);
  if (known && existsSync(known)) return known;
  const path = join(RUN_DIR, `${id.replace(/[^\w-]/g, "")}.${ext}`);
  await fetchAsset(id, path);
  kept.set(id, path);
  return path;
}

async function putWithRetry(target: RenderOutputTarget, path: string, tries = 3): Promise<{ storage_path: string; storage_target_id: string | null; size: number }> {
  const body = readFileSync(path);
  let last: unknown = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetch(target.url, { method: target.method, headers: target.headers, body: body as unknown as BodyInit, signal: AbortSignal.timeout(300_000) });
      if (res.ok) return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(path).size };
      last = new Error(`upload failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      if (res.status < 500) break;
    } catch (error) {
      last = error;
    }
    if (attempt < tries) await new Promise((r) => setTimeout(r, attempt * 5_000));
  }
  throw last instanceof Error ? last : new Error("upload failed");
}

// Runs presenter.py and returns its result line (JSON). Its log (counts and
// timings only) goes to a file whose last lines are printed, so the reason
// for a failure is known. It is stopped at STOP_AT, so the job ends within
// the workflow's time limit and reports what it could not finish.
function runPresenter(args: string[], dir: string, what: string): Record<string, unknown> {
  const timeout = STOP_AT - Date.now();
  if (timeout < 5 * 60_000) throw new Error(`not enough time left in this run for ${what}`);
  const logPath = join(dir, "presenter.log");
  const fd = openSync(logPath, "w");
  let run;
  try {
    run = spawnSync(PYTHON, [join(PRESENTER_DIR, "presenter.py"), ...args], { stdio: ["ignore", "pipe", fd], encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout });
  } finally {
    closeSync(fd);
  }
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split(/\r?\n/).filter((l) => l && !/Warning|warnings\.warn|^\s+return |^\s+warn\(/.test(l)) : [];
  for (const line of log.slice(-5)) console.log(`  ${what}: ${line.slice(0, 200)}`);
  if (run.status !== 0) {
    const reason = run.signal === "SIGTERM" ? "it ran out of time" : (log.pop() ?? `it exited ${run.status ?? run.signal}`).replace(/^presenter:\s*/, "");
    throw new Error(reason.slice(0, 300));
  }
  const last = (run.stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
  try {
    return JSON.parse(last) as Record<string, unknown>;
  } catch {
    throw new Error(`${what} gave no result`);
  }
}

// Failures that would happen again the same way: not tried again.
const PERMANENT = /no face|too short|too small|could not be read|another version|do not match|not valid|size is missing|has no frames/i;

async function runPart(job: PresenterPartJob): Promise<"done" | "failed" | "budget"> {
  const dir = mkdtempSync(join(RUN_DIR, "part-"));
  const what = `part ${job.part} of ${short(job.lipsyncId)}`;
  const report = async (body: Record<string, unknown>) => {
    const res = await post("/api/render/presenter-part-complete", { lipsyncId: job.lipsyncId, part: job.part, ...body });
    if (!res.ok) console.error(`presenter-part-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
  try {
    const voice = await keptAsset(job.voiceAssetId, "audio");
    const hd = await keptAsset(job.hdAssetId, "mp4");
    const data = await keptAsset(job.dataAssetId, "npz");
    const out = join(dir, "part.mp4");
    const started = Date.now();
    const result = runPresenter([
      "lipsync", "--root", PRESENTER_ROOT, "--hd", hd, "--data", data, "--voice", voice, "--out", out,
      "--start", String(job.start), "--end", String(job.end), "--fps", String(job.fps), "--kind", job.kind,
      "--seconds", job.seconds.toFixed(3),
      ...(job.kind === "circle" ? ["--circle-size", String(job.circleSize)] : []),
      ...(job.last ? ["--until-voice"] : []),
    ], dir, what);
    const file = await putWithRetry(job.output, out);
    const took = Math.round((Date.now() - started) / 60_000);
    await report({ ok: true, file, frames: result.frames, minutes: took });
    console.log(`${what} made: ${result.frames ?? "?"} ${job.kind} frames at ${job.fps} a second in ${took} min`);
    return "done";
  } catch (error) {
    if (error instanceof BudgetRefusal) {
      console.log(`${what} waits: ${error.message}`);
      await report({ ok: false, wait: true, error: error.message });
      return "budget";
    }
    const message = error instanceof Error ? error.message : "the part could not be made";
    console.error(`${what} failed: ${message}`);
    await report({ ok: false, error: message, retry: !PERMANENT.test(message) });
    return "failed";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runLook(job: PresenterLookJob): Promise<"done" | "failed" | "budget"> {
  const dir = mkdtempSync(join(RUN_DIR, "look-"));
  const what = `look ${short(job.lookId)}`;
  const report = async (body: Record<string, unknown>) => {
    const res = await post("/api/render/presenter-complete", { brandId: job.brandId, lookId: job.lookId, ...body });
    if (!res.ok) console.error(`presenter-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
  try {
    const source = join(dir, "source");
    await fetchAsset(job.sourceAssetId, source);
    const files = {
      hd: join(dir, "look.mp4"),
      data: join(dir, "look.npz"),
      wideHd: join(dir, "wide.mp4"),
      wideData: join(dir, "wide.npz"),
      cutout: join(dir, "person.png"),
      still: join(dir, "still.jpg"),
    };
    const wide = Boolean(job.wideHdOutput && job.wideDataOutput);
    const started = Date.now();
    const result = runPresenter([
      "prepare", "--root", PRESENTER_ROOT, "--source", source, "--hd", files.hd, "--data", files.data,
      ...(job.blur ? ["--blur"] : []),
      ...(wide ? ["--wide-hd", files.wideHd, "--wide-data", files.wideData] : []),
      ...(job.cutoutOutput ? ["--cutout", files.cutout] : []),
      ...(job.stillOutput ? ["--still", files.still] : []),
    ], dir, what);
    rmSync(source, { force: true });
    const hd = await putWithRetry(job.hdOutput, files.hd);
    const data = await putWithRetry(job.dataOutput, files.data);
    // The extras: a look without them still serves short videos.
    const problems = [result.wide_error, result.cutout_error, result.still_error].filter((v): v is string => typeof v === "string" && v.length > 0);
    let wideHd = null;
    let wideData = null;
    let cutout = null;
    let still = null;
    try {
      if (wide && job.wideHdOutput && job.wideDataOutput && existsSync(files.wideHd) && existsSync(files.wideData) && !result.wide_error) {
        wideHd = await putWithRetry(job.wideHdOutput, files.wideHd);
        wideData = await putWithRetry(job.wideDataOutput, files.wideData);
      }
    } catch (error) {
      wideHd = wideData = null;
      problems.push(`the 16:9 close-up did not upload (${error instanceof Error ? error.message : "failed"})`);
    }
    try {
      if (job.cutoutOutput && existsSync(files.cutout) && !result.cutout_error) cutout = await putWithRetry(job.cutoutOutput, files.cutout);
    } catch (error) {
      problems.push(`the cut-out did not upload (${error instanceof Error ? error.message : "failed"})`);
    }
    try {
      if (job.stillOutput && existsSync(files.still) && !result.still_error) still = await putWithRetry(job.stillOutput, files.still);
    } catch (error) {
      problems.push(`the still did not upload (${error instanceof Error ? error.message : "failed"})`);
    }
    await report({
      ok: true, hd, data, wideHd, wideData, cutout, still,
      stillFace: still ? result.still_face : undefined,
      cutoutFace: cutout ? result.cutout_face : undefined,
      extrasError: problems.join("; ").slice(0, 300) || undefined, frames: result.frames, seconds: result.seconds,
    });
    console.log(`${what} prepared (${result.frames ?? "?"} frames in ${Math.round((Date.now() - started) / 60_000)} min${wideHd ? ", with the 16:9 close-up" : ""}${cutout ? ", with the cut-out" : ""}${still ? ", with the still" : ""})`);
    return "done";
  } catch (error) {
    if (error instanceof BudgetRefusal) {
      console.log(`${what} waits: ${error.message}`);
      await report({ ok: false, wait: true, error: error.message });
      return "budget";
    }
    const message = error instanceof Error ? error.message : "the look could not be prepared";
    console.error(`${what} failed: ${message}`);
    await report({ ok: false, error: message, retry: !PERMANENT.test(message) });
    return "failed";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runPhoto(job: PresenterPhotoJob): Promise<"done" | "failed" | "budget"> {
  const dir = mkdtempSync(join(RUN_DIR, "photo-"));
  const what = `photo ${short(job.photoId)}`;
  const report = async (body: Record<string, unknown>) => {
    const res = await post("/api/render/presenter-complete", { brandId: job.brandId, photoId: job.photoId, ...body });
    if (!res.ok) console.error(`presenter-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
  try {
    const source = join(dir, "source");
    await fetchAsset(job.sourceAssetId, source);
    const files = { still: join(dir, "still.jpg"), cutout: join(dir, "person.png") };
    const started = Date.now();
    const result = runPresenter(["photo", "--root", PRESENTER_ROOT, "--source", source, "--still", files.still, "--cutout", files.cutout], dir, what);
    rmSync(source, { force: true });
    const still = await putWithRetry(job.stillOutput, files.still);
    // The cut-out is an extra: covers use the whole photo without it.
    const problems = [result.cutout_error].filter((v): v is string => typeof v === "string" && v.length > 0);
    let cutout = null;
    try {
      if (existsSync(files.cutout) && !result.cutout_error) cutout = await putWithRetry(job.cutoutOutput, files.cutout);
    } catch (error) {
      problems.push(`the cut-out did not upload (${error instanceof Error ? error.message : "failed"})`);
    }
    await report({
      ok: true, still, stillFace: result.still_face, cutout,
      cutoutFace: cutout ? result.cutout_face : undefined,
      extrasError: problems.join("; ").slice(0, 300) || undefined,
    });
    console.log(`${what} prepared (in ${Math.round((Date.now() - started) / 60_000)} min${cutout ? ", with the cut-out" : ""})`);
    return "done";
  } catch (error) {
    if (error instanceof BudgetRefusal) {
      console.log(`${what} waits: ${error.message}`);
      await report({ ok: false, wait: true, error: error.message });
      return "budget";
    }
    const message = error instanceof Error ? error.message : "the photo could not be prepared";
    console.error(`${what} failed: ${message}`);
    await report({ ok: false, error: message, retry: !PERMANENT.test(message) });
    return "failed";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (!APP_URL || !SECRET) die("APP_URL and CRON_SECRET must be set.");
  if (!lipsyncReady()) die("The presenter is not set up in this run (scripts/presenter/setup.sh lipsync did not finish).");
  let parts = 0;
  let looks = 0;
  let photos = 0;
  let failed = 0;
  while (Date.now() < NEW_WORK_UNTIL) {
    const left = STOP_AT - Date.now();
    if (left < PART_NEEDS_MS) break;
    // Near the end of the run, only parts: a look would not finish in time.
    const looksToo = left >= LOOK_NEEDS_MS;
    let result: { partJob?: PresenterPartJob; lookJob?: PresenterLookJob; photoJob?: PresenterPhotoJob; empty?: boolean; error?: string };
    try {
      const res = await fetch(`${APP_URL}/api/render/presenter-claim${looksToo ? "" : "?looks=0"}`, { method: "POST", headers: auth });
      if (!res.ok) throw new Error(`presenter-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      result = (await res.json()) as typeof result;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "presenter-claim error");
      break;
    }
    let outcome: "done" | "failed" | "budget";
    if (result.partJob) {
      outcome = await runPart(result.partJob);
      if (outcome === "done") parts++;
    } else if (result.lookJob) {
      outcome = await runLook(result.lookJob);
      if (outcome === "done") looks++;
    } else if (result.photoJob) {
      outcome = await runPhoto(result.photoJob);
      if (outcome === "done") photos++;
    } else {
      if (result.error) console.error(`presenter-claim reported: ${result.error}`);
      break;
    }
    if (outcome === "failed") failed++;
    // Today's downloads are kept for the posts due: the rest waits for tomorrow.
    if (outcome === "budget") break;
  }
  console.log(`presenter worker finished: ${parts} lip-sync part(s) made, ${looks} look(s) and ${photos} photo(s) prepared${failed ? `, ${failed} failed` : ""}, in ${Math.round((Date.now() - RUN_STARTED) / 60_000)} min.`);
  cleanUp();
}

main().catch((error) => die(error instanceof Error ? error.message : String(error)));
