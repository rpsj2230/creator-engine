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
import { fileURLToPath } from "node:url";
import { buildFfmpegArgs, type RenderFiles } from "../src/lib/media/ffmpeg";
import { piperArgs, piperModelFor, piperText, wavToMp3Args } from "../src/lib/media/piper";
import { kokoroArgs, kokoroLangCode, kokoroVoiceFor, parseSceneSeconds } from "../src/lib/media/kokoro";
import { isVoiceSpec, STANDARD_VOICE, voiceLanguage } from "../src/lib/media/builtin-voices";
import { generateImage, imagePrompt } from "../src/lib/media/image-gen";
import { withImageStyle } from "../src/lib/brand-kit/identity";
import type { RenderJob, SlidesJob, VoiceJob } from "../src/lib/media/render-job";
import { canGhost, parseBbox, placeBlock, SLIDE_FRAME, SLIDE_SCALES, slideAlphaArgs, slideAss, slideMeasureArgs, slideRenderArgs } from "../src/lib/media/slides";
import type { RenderSpec } from "../src/lib/media/render-spec";
import { buildCaptions, parseSilences, type Silence } from "../src/lib/media/captions";
import { fitScenesToAudio, planScenes, VOICE_TAIL_SECONDS } from "../src/lib/media/scenes";

const APP_URL = (process.env.APP_URL ?? "").replace(/\/$/, "");
const SECRET = process.env.CRON_SECRET ?? "";
const FONT = process.env.RENDER_FONT ?? "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const FONT_BOLD = process.env.RENDER_FONT_BOLD ?? "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
// Hindi captions need a font with Devanagari letters; used only if it is installed.
const FONT_HINDI_PATH = process.env.RENDER_FONT_HINDI ?? join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "fonts", "NotoSansDevanagari-Bold.ttf");
const FONT_HINDI = existsSync(FONT_HINDI_PATH) ? FONT_HINDI_PATH : undefined;
// The caption fonts ship with the repository, so nothing has to be installed.
const FONTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "fonts");
const CAPTION_FONT = "Inter";
const CAPTION_FONT_HINDI = "Noto Sans Devanagari";
const MAX_JOBS = Number(process.env.RENDER_MAX_JOBS ?? "3") || 3;
const auth = { Authorization: `Bearer ${SECRET}` };

// Offline voice engines are optional and off unless the workflow set them up.
// Kokoro (preferred: better English, Apache-2.0) runs via a small Python script;
// Piper is the alternative. Either only engages when the online engines failed.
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

const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const KOKORO_MODEL = process.env.KOKORO_MODEL ?? "";
const KOKORO_VOICES = process.env.KOKORO_VOICES ?? "";
const KOKORO_VOICE_EN = process.env.KOKORO_VOICE_EN || "af_heart";
const KOKORO_VOICE_HI = process.env.KOKORO_VOICE_HI || "hf_alpha";
const KOKORO_SCRIPT = process.env.KOKORO_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), "kokoro_tts.py");
function kokoroReady(): boolean {
  return process.env.KOKORO_ENABLED === "1" && existsSync(KOKORO_MODEL) && existsSync(KOKORO_VOICES) && existsSync(KOKORO_SCRIPT);
}
function offlineReady(): boolean {
  return kokoroReady() || piperReady();
}

// Synthesizes the voiceover to a wav with whichever offline engine is set up
// (Kokoro preferred), and returns which engine ran. Throws on failure.
function synthOffline(job: VoiceJob, outWav: string): { engine: string; sceneSeconds: number[] | null } {
  const text = piperText(job.script); // generic markup stripper, fine for both
  if (kokoroReady()) {
    // Each scene is recorded on its own, so its exact length is known and the
    // pictures and captions can follow the voice. The scenes are planned here
    // exactly as the app plans them from the same words.
    const scenes = planScenes(job.script);
    const input = JSON.stringify(scenes.map((scene) => piperText(scene.narration)));
    const record = (voice: string, lang: string, speed: number) =>
      spawnSync(PYTHON_BIN, kokoroArgs({ script: KOKORO_SCRIPT, model: KOKORO_MODEL, voices: KOKORO_VOICES, voice, lang, out: outWav, segments: true, speed }), { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

    // First the voice chosen in Settings; if it cannot be recorded, the
    // engine's standard voice for the language, so the post still gets a voice.
    const standard = STANDARD_VOICE[voiceLanguage(job.language)];
    const fromEnv = { spec: kokoroVoiceFor(job.language, { en: KOKORO_VOICE_EN, hi: KOKORO_VOICE_HI }), lang: kokoroLangCode(job.language), speed: 1 };
    const chosen = job.voice && isVoiceSpec(job.voice.spec) ? job.voice : fromEnv;
    let run = record(chosen.spec, chosen.lang, chosen.speed);
    let engine = `kokoro, ${chosen.spec}`;
    if (run.status !== 0 && (chosen.spec !== standard.spec || chosen.lang !== standard.lang)) {
      console.error(`voice ${chosen.spec} could not be recorded (${(run.stderr ?? "").slice(-200).trim()}); using the standard voice`);
      run = record(standard.spec, standard.lang, 1);
      engine = `kokoro, ${standard.spec} (standard voice)`;
    }
    if (run.status === 0) return { engine, sceneSeconds: parseSceneSeconds(run.stdout ?? "", scenes.length) };
    // Both failed: a second engine takes over when it is installed.
    if (!piperReady()) throw new Error(`kokoro exited ${run.status}: ${(run.stderr ?? "").slice(-400)}`);
    console.error(`kokoro could not record (${(run.stderr ?? "").slice(-200).trim()}); using Piper`);
  }
  const model = piperModelFor(job.language, {
    en: existsSync(PIPER_VOICE_EN) ? PIPER_VOICE_EN : null,
    hi: existsSync(PIPER_VOICE_HI) ? PIPER_VOICE_HI : null,
  });
  if (!model) throw new Error(`No offline voice model configured for ${job.language}.`);
  const run = spawnSync(PIPER_BIN, piperArgs(model, outWav), {
    input: text,
    cwd: dirname(PIPER_BIN), // so bundled espeak-ng-data is found
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(`piper exited ${run.status}: ${(run.stderr ?? "").slice(-400)}`);
  return { engine: "piper", sceneSeconds: null };
}
function probeSeconds(path: string): number {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path], { encoding: "utf8" });
  const n = Number((r.stdout ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The pauses in a recording, so captions can be placed between them.
function voiceSilences(path: string): Silence[] {
  const run = spawnSync("ffmpeg", ["-hide_banner", "-i", path, "-af", "silencedetect=noise=-38dB:d=0.18", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return run.status === 0 ? parseSilences(run.stderr ?? "") : [];
}

// AI image generation (Cloudflare Workers AI) for scenes with no owner media.
const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID ?? "";
const CF_API_TOKEN = process.env.CF_API_TOKEN ?? "";
const CF_IMAGE_MODEL = process.env.CF_IMAGE_MODEL || undefined;
function imageGenReady(): boolean {
  return Boolean(CF_ACCOUNT_ID && CF_API_TOKEN);
}
async function makeSceneImage(dir: string, index: number, caption: string, imageStyle = ""): Promise<string> {
  const ask = (prompt: string) => generateImage({ accountId: CF_ACCOUNT_ID, token: CF_API_TOKEN, model: CF_IMAGE_MODEL, prompt: withImageStyle(prompt, imageStyle) });
  let bytes: Uint8Array;
  try {
    bytes = await ask(imagePrompt(caption, { index }));
  } catch {
    // The picture service sometimes refuses a harmless request. Ask once more
    // for a plain general scene before falling back to a branded background.
    bytes = await ask(imagePrompt("", { index: index + 1 }));
  }
  const path = join(dir, `scene${index}.png`);
  writeFileSync(path, Buffer.from(bytes));
  return path;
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

// Built-in music ships in the repository (public/music). The worker reads it
// from its own checkout, and falls back to the deployed app's copy.
const MUSIC_DIR = process.env.MUSIC_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "public", "music");

async function builtInMusic(key: string, dir: string): Promise<string | null> {
  if (!/^[a-z0-9-]{1,40}$/.test(key)) return null;
  const local = join(MUSIC_DIR, `${key}.mp3`);
  if (existsSync(local)) return local;
  const res = await fetch(`${APP_URL}/music/${key}.mp3`);
  if (!res.ok) throw new Error(`built-in track ${key}: HTTP ${res.status}`);
  const dest = join(dir, "music.mp3");
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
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

// Records a post's voiceover with the built-in voice and uploads the mp3.
async function runVoiceJob(job: VoiceJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  try {
    const wav = join(dir, "voice.wav");
    const mp3 = join(dir, "voice.mp3");
    const { engine, sceneSeconds } = synthOffline(job, wav);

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
      sceneSeconds,
    });
    console.log(`voiced ${job.contentId} (built-in voice: ${engine})`);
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

    // The scene lengths in the job are estimates from word counts. Fit them to
    // the voice as it was actually recorded, so captions stay with the words
    // and the video ends when the narration does.
    const voiceSeconds = probeSeconds(audioPath);
    const plannedSeconds = job.scenes.reduce((sum, s) => sum + s.seconds, 0);
    const scenes = fitScenesToAudio(job.scenes, voiceSeconds);
    console.log(`voice ${voiceSeconds.toFixed(1)} s, planned ${plannedSeconds.toFixed(1)} s, video ${scenes.reduce((sum, s) => sum + s.seconds, 0).toFixed(1)} s`);

    const scenePaths: (string | null)[] = [];
    const sceneKinds: ("image" | "video" | null)[] = [];
    const captionFiles: (string | null)[] = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (scene.mediaAssetId && scene.mediaKind) {
        // The owner's own clip/image for this scene.
        const p = join(dir, `scene${i}.media`);
        await downloadAsset(scene.mediaAssetId, p);
        scenePaths.push(p);
        sceneKinds.push(scene.mediaKind);
      } else if (imageGenReady()) {
        // No media: generate a relevant image instead of a plain card.
        try {
          scenePaths.push(await makeSceneImage(dir, i, scene.caption, job.imageStyle ?? ""));
          sceneKinds.push("image");
        } catch (error) {
          console.error(`image gen scene ${i}: ${error instanceof Error ? error.message : "failed"}`);
          scenePaths.push(null);
          sceneKinds.push(null);
        }
      } else {
        scenePaths.push(null);
        sceneKinds.push(null);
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

    let musicPath: string | null = null;
    if (job.musicAssetId) {
      try {
        musicPath = join(dir, "music.mp3");
        await downloadAsset(job.musicAssetId, musicPath);
      } catch (error) {
        console.error(`music download: ${error instanceof Error ? error.message : "failed"}`);
        musicPath = null; // a missing music bed must not fail the render
      }
    }
    if (!musicPath && job.musicTrack) {
      try {
        musicPath = await builtInMusic(job.musicTrack, dir);
      } catch (error) {
        console.error(`built-in music: ${error instanceof Error ? error.message : "failed"}`);
        musicPath = null;
      }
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
      musicUrl: musicPath ? "music" : null,
      watermark: job.watermark
        ? { url: "", position: job.watermark.position, opacity: job.watermark.opacity, scale: job.watermark.scale, margin: job.watermark.margin }
        : null,
      scenes: scenes.map((s, index) => ({
        index,
        caption: s.caption,
        seconds: s.seconds,
        mediaUrl: scenePaths[index],
        mediaKind: sceneKinds[index],
      })),
    };

    // Captions that keep time with the voice: a few words at a time, each
    // appearing as it is spoken, large and outlined on a dark band.
    const captionsAssPath = join(dir, "captions.ass");
    writeFileSync(
      captionsAssPath,
      buildCaptions({
        width: job.frame.width,
        height: job.frame.height,
        scenes: scenes.map((s) => ({ text: s.narration?.trim() || s.caption.replace(/\s+/g, " "), seconds: s.seconds })),
        tail: voiceSeconds > 0 ? VOICE_TAIL_SECONDS : 0,
        silences: voiceSilences(audioPath),
        textColor: job.colors.text,
        accentColor: job.colors.accent,
        font: CAPTION_FONT,
        hindiFont: CAPTION_FONT_HINDI,
      }),
    );

    const outPath = join(dir, "out.mp4");
    const files: RenderFiles = { scenePaths, captionFiles, audioPath, watermarkPath, musicPath, fontPath: FONT, fontPathBold: FONT_BOLD, fontPathDevanagari: FONT_HINDI, captionsAssPath, captionFontsDir: existsSync(FONTS_DIR) ? FONTS_DIR : null, outPath };
    const args = buildFfmpegArgs(spec, files);

    const run = spawnSync("ffmpeg", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`ffmpeg exited ${run.status}: ${(run.stderr ?? "").slice(-600)}`);

    // Quality gate: a broken render must fail the job, not upload garbage.
    const dims = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", outPath], { encoding: "utf8" });
    const [w, h] = (dims.stdout ?? "").trim().split(",").map(Number);
    if (w !== spec.width || h !== spec.height) throw new Error(`render QC failed: expected ${spec.width}x${spec.height}, got ${w || "?"}x${h || "?"}`);
    if (!(probeSeconds(outPath) > 0)) throw new Error("render QC failed: output has no duration");
    const audioCodec = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", outPath], { encoding: "utf8" }).stdout?.trim();
    if (audioCodec !== "audio") throw new Error("render QC failed: output has no audio track");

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

// ------------------------------------------------------------------ slides
async function slidesClaim(): Promise<{ slidesJob?: SlidesJob; empty?: boolean; error?: string }> {
  const res = await fetch(`${APP_URL}/api/render/slides-claim`, { method: "POST", headers: auth });
  if (!res.ok) throw new Error(`slides-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { slidesJob?: SlidesJob; empty?: boolean; error?: string };
}

// Draws every slide of a carousel or image post as a branded JPEG. Each slide's
// text is measured as actually drawn and shrunk until it fits, so nothing can
// run off the edge whatever the font or language.
async function runSlidesJob(job: SlidesJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "slides-"));
  const report = (body: Record<string, unknown>) => post("/api/render/slides-complete", body);
  try {
    let watermark: { path: string; scale: number; opacity: number; ghost: boolean } | null = null;
    if (job.watermark) {
      try {
        const path = join(dir, "watermark.png");
        await downloadAsset(job.watermark.assetId, path);
        // A mark with a transparent background is also drawn large and faint
        // behind the text; one on a solid background only goes in the corner.
        const alpha = spawnSync("ffmpeg", slideAlphaArgs(path), { encoding: "utf8" });
        watermark = { path, scale: job.watermark.scale, opacity: job.watermark.opacity, ghost: canGhost(`${alpha.stdout ?? ""}${alpha.stderr ?? ""}`) };
      } catch (error) {
        console.error(`slide watermark: ${error instanceof Error ? error.message : "failed"}`); // a missing mark must not fail the slides
      }
    }

    const files: { storage_path: string; storage_target_id: string | null; size: number }[] = [];
    for (const [i, slide] of job.slides.entries()) {
      const ass = join(dir, `slide-${i}.ass`);
      const measureAt = 200;
      let chosen: { scale: number; top: number; barY: number } | null = null;
      for (const scale of SLIDE_SCALES) {
        writeFileSync(ass, slideAss(slide, job.theme, { scale, top: measureAt, measure: true }));
        const measured = spawnSync("ffmpeg", slideMeasureArgs(ass), { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
        const box = parseBbox(measured.stderr ?? "");
        if (!box) throw new Error(`slide ${i + 1}: the text could not be measured: ${(measured.stderr ?? "").slice(-300)}`);
        const place = placeBlock(box, measureAt, slide.role);
        chosen = { scale, top: place.top, barY: place.barY };
        if (place.fits) break;
      }
      if (!chosen) throw new Error(`slide ${i + 1}: no text size was tried`);

      const outPath = join(dir, `slide-${i}.jpg`);
      writeFileSync(ass, slideAss(slide, job.theme, { scale: chosen.scale, top: chosen.top }));
      const run = spawnSync("ffmpeg", slideRenderArgs({ assPath: ass, outPath, theme: job.theme, barY: chosen.barY, watermark }), { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      if (run.status !== 0) throw new Error(`slide ${i + 1}: ffmpeg exited ${run.status}: ${(run.stderr ?? "").slice(-400)}`);

      // Quality gate: the right size, and a real image rather than an empty file.
      const dims = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", outPath], { encoding: "utf8" });
      const [w, h] = (dims.stdout ?? "").trim().split(",").map(Number);
      if (w !== SLIDE_FRAME.width || h !== SLIDE_FRAME.height) throw new Error(`slide ${i + 1}: QC failed, expected ${SLIDE_FRAME.width}x${SLIDE_FRAME.height}, got ${w || "?"}x${h || "?"}`);
      const size = statSync(outPath).size;
      if (size < 8000) throw new Error(`slide ${i + 1}: QC failed, the image is nearly empty (${size} bytes)`);

      const target = job.outputs[i];
      if (!target) throw new Error(`slide ${i + 1}: no upload destination`);
      const put = await fetch(target.url, { method: target.method, headers: target.headers, body: readFileSync(outPath) });
      if (!put.ok) throw new Error(`slide ${i + 1}: upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
      files.push({ storage_path: target.storage_path, storage_target_id: target.storage_target_id, size });
    }
    await report({ contentId: job.contentId, ok: true, files });
    console.log(`drew ${files.length} slide(s) for ${job.contentId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "slides failed";
    console.error(`slides ${job.contentId} failed: ${message}`);
    await report({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (!APP_URL || !SECRET) die("APP_URL and CRON_SECRET must be set.");
  let voiced = 0;
  let rendered = 0;

  // Offline voice first, so a post voiced in this run is also rendered.
  if (offlineReady()) {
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
  } else if (process.env.KOKORO_ENABLED === "1" || process.env.PIPER_ENABLED === "1") {
    // Normal when no voiceover was waiting: the voice is only installed when needed.
    console.log("The built-in voice was not installed in this run (no voiceover was waiting when it started).");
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
  // Slide images for carousel and image posts.
  let slideSets = 0;
  for (let i = 0; i < MAX_JOBS; i++) {
    let result;
    try {
      result = await slidesClaim();
    } catch (error) {
      console.error(error instanceof Error ? error.message : "slides-claim error");
      break;
    }
    if (result.empty || !result.slidesJob) {
      if (result.error) {
        console.error(`slides-claim reported: ${result.error}`);
        continue;
      }
      break;
    }
    await runSlidesJob(result.slidesJob);
    slideSets++;
  }
  console.log(`worker finished: ${voiced} voiced, ${rendered} rendered, ${slideSets} slide set(s) drawn.`);
}

main().catch((error) => die(error instanceof Error ? error.message : String(error)));
