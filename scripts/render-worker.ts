/*
 * Video render worker. Runs in GitHub Actions (where FFmpeg and binaries are
 * available), not on Vercel. It claims posts that have a voiceover but no
 * assembled video, downloads their assets through the authenticated render API,
 * runs FFmpeg to build a vertical MP4 (captions + watermark + voiceover), uploads
 * the result straight to storage, and reports the outcome.
 *
 * Run with:  npx tsx scripts/render-worker.ts
 * Env:       APP_URL, CRON_SECRET, [RENDER_FONT], [RENDER_MAX_JOBS]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildFfmpegArgs, type RenderFiles } from "../src/lib/media/ffmpeg";
import { piperArgs, piperModelFor, piperText, wavToMp3Args } from "../src/lib/media/piper";
import type { RenderJob, VoiceJob } from "../src/lib/media/render-job";
import type { RenderSpec } from "../src/lib/media/render-spec";

const APP_URL = (process.env.APP_URL ?? "").replace(/\/$/, "");
const SECRET = process.env.CRON_SECRET ?? "";
const FONT = process.env.RENDER_FONT ?? "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const MAX_JOBS = Number(process.env.RENDER_MAX_JOBS ?? "3") || 3;
const auth = { Authorization: `Bearer ${SECRET}` };

// Piper (offline voice) is optional and off unless the workflow set it up.
const PIPER_BIN = process.env.PIPER_BIN ?? "";
const PIPER_VOICE_EN = process.env.PIPER_VOICE_EN ?? "";
const PIPER_VOICE_HI = process.env.PIPER_VOICE_HI ?? "";
function piperReady(): boolean {
  return (
    process.env.PIPER_ENABLED === "1" &&
    Boolean(PIPER_BIN) &&
    existsSync(PIPER_BIN) &&
    (existsSync(PIPER_VOICE_EN) || existsSync(PIPER_VOICE_HI))
  );
}
function probeSeconds(path: string): number {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path], { encoding: "utf8" });
  const n = Number((r.stdout ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

async function claim(): Promise<{ job?: RenderJob; empty?: boolean; error?: string }> {
  const res = await fetch(`${APP_URL}/api/render/claim`, { method: "POST", headers: auth });
  if (!res.ok) throw new Error(`claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { job?: RenderJob; empty?: boolean; error?: string };
}

async function downloadAsset(id: string, dest: string): Promise<void> {
  const res = await fetch(`${APP_URL}/api/render/asset/${id}`, { headers: auth });
  if (!res.ok) throw new Error(`asset ${id}: HTTP ${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function post(pathname: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${APP_URL}${pathname}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function complete(body: Record<string, unknown>): Promise<void> {
  const res = await post("/api/render/complete", body);
  if (!res.ok) console.error(`complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function voiceComplete(body: Record<string, unknown>): Promise<void> {
  const res = await post("/api/render/voice-complete", body);
  if (!res.ok) console.error(`voice-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function voiceClaim(): Promise<{ voiceJob?: VoiceJob; empty?: boolean; error?: string }> {
  const res = await fetch(`${APP_URL}/api/render/voice-claim`, { method: "POST", headers: auth });
  if (!res.ok) throw new Error(`voice-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { voiceJob?: VoiceJob; empty?: boolean; error?: string };
}

// Synthesizes a post's voiceover offline with Piper and uploads the mp3.
async function runVoiceJob(job: VoiceJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  try {
    const model = piperModelFor(job.language, {
      en: existsSync(PIPER_VOICE_EN) ? PIPER_VOICE_EN : null,
      hi: existsSync(PIPER_VOICE_HI) ? PIPER_VOICE_HI : null,
    });
    if (!model) throw new Error(`No offline (Piper) voice model configured for ${job.language}.`);

    const wav = join(dir, "voice.wav");
    const mp3 = join(dir, "voice.mp3");
    const synth = spawnSync(PIPER_BIN, piperArgs(model, wav), {
      input: piperText(job.script),
      cwd: dirname(PIPER_BIN), // so bundled espeak-ng-data is found
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (synth.status !== 0) throw new Error(`piper exited ${synth.status}: ${(synth.stderr ?? "").slice(-400)}`);

    const enc = spawnSync("ffmpeg", wavToMp3Args(wav, mp3), { encoding: "utf8" });
    if (enc.status !== 0) throw new Error(`mp3 encode failed: ${(enc.stderr ?? "").slice(-300)}`);

    const bytes = readFileSync(mp3);
    const put = await fetch(job.output.url, { method: job.output.method, headers: job.output.headers, body: bytes });
    if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);

    await voiceComplete({
      contentId: job.contentId,
      ok: true,
      storage_path: job.output.storage_path,
      storage_target_id: job.output.storage_target_id,
      size: statSync(mp3).size,
      seconds: probeSeconds(mp3),
    });
    console.log(`voiced ${job.contentId} (offline)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "offline voice failed";
    console.error(`voice ${job.contentId} failed: ${message}`);
    await voiceComplete({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function renderJob(job: RenderJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "render-"));
  try {
    // Download the voiceover and any per-scene media.
    const audioPath = join(dir, "voice.mp3");
    await downloadAsset(job.audioAssetId, audioPath);

    const scenePaths: (string | null)[] = [];
    const captionFiles: (string | null)[] = [];
    for (let i = 0; i < job.scenes.length; i++) {
      const scene = job.scenes[i];
      if (scene.mediaAssetId && scene.mediaKind) {
        const p = join(dir, `scene${i}.media`);
        await downloadAsset(scene.mediaAssetId, p);
        scenePaths.push(p);
      } else {
        scenePaths.push(null);
      }
      if (scene.caption.trim()) {
        const c = join(dir, `caption${i}.txt`);
        writeFileSync(c, scene.caption);
        captionFiles.push(c);
      } else {
        captionFiles.push(null);
      }
    }

    let watermarkPath: string | null = null;
    if (job.watermark) {
      watermarkPath = join(dir, "watermark.png");
      await downloadAsset(job.watermark.assetId, watermarkPath);
    }

    // Assemble the spec the pure builder expects.
    const spec: RenderSpec = {
      width: job.frame.width,
      height: job.frame.height,
      fps: job.fps,
      backgroundColor: job.colors.background,
      accentColor: job.colors.accent,
      textColor: job.colors.text,
      headingFont: job.headingFont,
      audioUrl: "",
      musicUrl: null,
      watermark: job.watermark
        ? { url: "", position: job.watermark.position, opacity: job.watermark.opacity, scale: job.watermark.scale, margin: job.watermark.margin }
        : null,
      scenes: job.scenes.map((s, index) => ({
        index,
        caption: s.caption,
        seconds: s.seconds,
        mediaUrl: scenePaths[index],
        mediaKind: s.mediaKind,
      })),
    };

    const outPath = join(dir, "out.mp4");
    const files: RenderFiles = { scenePaths, captionFiles, audioPath, watermarkPath, fontPath: FONT, outPath };
    const args = buildFfmpegArgs(spec, files);

    const run = spawnSync("ffmpeg", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`ffmpeg exited ${run.status}: ${(run.stderr ?? "").slice(-600)}`);

    // Upload the finished MP4 straight to storage.
    const bytes = readFileSync(outPath);
    const put = await fetch(job.output.url, { method: job.output.method, headers: job.output.headers, body: bytes });
    if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);

    await complete({
      contentId: job.contentId,
      ok: true,
      storage_path: job.output.storage_path,
      storage_target_id: job.output.storage_target_id,
      size: statSync(outPath).size,
    });
    console.log(`rendered ${job.contentId} (${statSync(outPath).size} bytes)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "render failed";
    console.error(`render ${job.contentId} failed: ${message}`);
    await complete({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (!APP_URL || !SECRET) die("APP_URL and CRON_SECRET must be set.");
  let voiced = 0;
  let rendered = 0;

  // Offline voice first, so a post Piper voices in this run is also rendered.
  if (piperReady()) {
    for (let i = 0; i < MAX_JOBS; i++) {
      let result;
      try {
        result = await voiceClaim();
      } catch (error) {
        console.error(error instanceof Error ? error.message : "voice-claim error");
        break;
      }
      if (result.empty || !result.voiceJob) {
        if (result.error) {
          console.error(`voice-claim reported: ${result.error}`);
          continue;
        }
        break;
      }
      await runVoiceJob(result.voiceJob);
      voiced++;
    }
  } else if (process.env.PIPER_ENABLED === "1") {
    console.error("Piper is enabled but its binary or voice model is missing; skipping offline voice.");
  }

  for (let i = 0; i < MAX_JOBS; i++) {
    let result;
    try {
      result = await claim();
    } catch (error) {
      die(error instanceof Error ? error.message : "claim error");
    }
    if (result.empty || !result.job) {
      if (result.error) {
        console.error(`claim reported: ${result.error}`);
        continue;
      }
      break;
    }
    await renderJob(result.job);
    rendered++;
  }
  console.log(`worker finished: ${voiced} voiced (offline), ${rendered} rendered.`);
}

main().catch((error) => die(error instanceof Error ? error.message : String(error)));
