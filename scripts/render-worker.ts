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
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFfmpegArgs, type RenderFiles } from "../src/lib/media/ffmpeg";
import { piperArgs, piperModelFor, piperText, wavToMp3Args } from "../src/lib/media/piper";
import { kokoroArgs, kokoroLangCode, kokoroVoiceFor, parseSceneSeconds } from "../src/lib/media/kokoro";
import { isVoiceSpec, OWN_VOICE_SPEC, STANDARD_VOICE, voiceEngine, voiceLanguage } from "../src/lib/media/builtin-voices";
import { generateImage, imagePrompt } from "../src/lib/media/image-gen";
import { isPictureLimit, type ScenePicture } from "../src/lib/media/pictures";
import { coverrDownloadUrl, coverrVideoSearchUrl, coverrVideoUrl, downloadStock, isStockUrl, isStockVideoUrl, parseCoverrVideos, parsePexelsVideos, parsePixabayVideos, pexelsVideoSearchUrl, pixabayVideoSearchUrl, pickStock, pickStockVideo, searchStockDetailed, stockAvailable, stockQueries, stockReportLine, stockWasBusy, type StockOptions, type StockPhoto, type StockSearch, type StockVideo } from "../src/lib/media/stock";
import { withImageStyle } from "../src/lib/brand-kit/identity";
import type { FootageJob, PresenterLookJob, RenderJob, SlidesJob, StoryJob, VoiceJob } from "../src/lib/media/render-job";
import { hookSeconds } from "../src/lib/media/presenter-core";
import { canGhost, parseBbox, placeBlock, SLIDE_FRAME, SLIDE_SCALES, slideAlphaArgs, slideAss, slideMeasureArgs, slideRenderArgs } from "../src/lib/media/slides";
import type { RenderSpec } from "../src/lib/media/render-spec";
import { buildCaptions, captionsAss, chunkWords, parseSilences, timeWords, type Silence } from "../src/lib/media/captions";
import { PACE, previewArgs, punchIns, topicWords } from "../src/lib/media/pace";
import { matchLibrary, type LibraryClip } from "../src/lib/media/clip-library-core";
import { allowedVisuals, safePicturePrompt, safeQuery, visualTerms } from "../src/lib/media/visual-rules";
import { COVER_FRAME, COVER_MAX_BYTES, coverArgs, coverAss, THUMBNAIL_FRAME, TITLE_CARD, titleCardEvent, withTitleCard, type CoverTheme } from "../src/lib/media/cover";
import { boardEvents, PRESENTER_BOARD_AREA } from "../src/lib/media/boards";
import { WHITEBOARD_PAPER, whiteboardEvents, whiteboardTheme } from "../src/lib/media/whiteboard";
import { spanListBoards } from "../src/lib/media/board-timing";
import { storyCuts, storyPartArgs } from "../src/lib/media/story-cuts";
import { teaserArgs, teaserAss, teaserLength } from "../src/lib/media/teaser";
import { dropCaptionsDuring, sceneWindows } from "../src/lib/media/video-style";
import type { Board } from "../src/lib/media/visual-plan";
import { clipArgs, clipsFor, cutsFor, editedWords, flagSentences, footageCutArgs, isTalk, keptScript, parseSceneTimes, settlePlan, toSentences, type Flag, type HeardWord } from "../src/lib/media/footage";
import { chooseEdit, NARRATION_CLIP_SECONDS, narratedClipArgs, narrationScript, type NarrationLine } from "../src/lib/media/footage-narration";
import { estimateSeconds, fitScenesToAudio, planScenes, VOICE_TAIL_SECONDS } from "../src/lib/media/scenes";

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
// A run stops taking new work after this long (the job it is on finishes), so
// one run can make everything waiting without running into GitHub's time limit.
const RUN_STARTED = Date.now();
const RUN_BUDGET_MS = (Number(process.env.RENDER_RUN_MINUTES ?? "50") || 50) * 60_000;
const timeLeft = () => Date.now() - RUN_STARTED < RUN_BUDGET_MS;
const auth = { Authorization: `Bearer ${SECRET}` };

// Offline voice engines are optional and off unless the workflow set them up.
// Kokoro (preferred: better English, Apache-2.0) runs via a small Python script;
// Piper is the alternative. Either only engages when the online engines failed.
const PIPER_VOICE_EN = process.env.PIPER_VOICE_EN ?? "";
const PIPER_VOICE_HI = process.env.PIPER_VOICE_HI ?? "";
function piperReady(): boolean {
  // Piper runs as a Python package the workflow installs; it is ready when a
  // voice file is in place.
  return process.env.PIPER_ENABLED === "1" && (existsSync(PIPER_VOICE_EN) || existsSync(PIPER_VOICE_HI));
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
// The second engine (Pocket TTS): English voices, and the owner's own voice
// copied from a recording. Installed by the workflow only when it is needed.
const POCKET_SCRIPT = process.env.POCKET_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), "pocket_voice.py");
const POCKET_HF_HOME = process.env.POCKET_HF_HOME ?? "";
function pocketReady(): boolean {
  return process.env.POCKET_ENABLED === "1" && existsSync(POCKET_SCRIPT);
}
// The Hindi and Hinglish voice (Indus Pocket TTS): the second engine's package
// with its own model files, fetched by the workflow when it is needed.
const INDUS_SCRIPT = process.env.INDUS_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), "indus_voice.py");
const INDUS_DIR = process.env.INDUS_DIR ?? "";
function indusReady(): boolean {
  return process.env.POCKET_ENABLED === "1" && INDUS_DIR !== "" && existsSync(INDUS_SCRIPT) && existsSync(join(INDUS_DIR, "model.safetensors"));
}
// Microsoft "Read Aloud" voices (edge-tts, installed with the built-in voice).
const EDGE_SCRIPT = process.env.EDGE_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), "edge_voice.py");
function edgeReady(): boolean {
  return existsSync(EDGE_SCRIPT);
}
function offlineReady(): boolean {
  return kokoroReady() || piperReady() || pocketReady();
}

// The owner as presenter (scripts/presenter, presenter-core.ts): set up by the
// workflow only when presenter work is waiting (PRESENTER_ROOT). Lip-sync and
// look preparation run in one Python environment, the cloned voice in another.
const PRESENTER_ROOT = process.env.PRESENTER_ROOT ?? "";
const PRESENTER_DIR = join(dirname(fileURLToPath(import.meta.url)), "presenter");
const presenterPython = (part: "lipsync" | "voice") => join(PRESENTER_ROOT, `venv-${part}`, "bin", "python");
// setup.sh marks each part ready only once all of it has worked.
const lipsyncReady = () => Boolean(PRESENTER_ROOT) && existsSync(join(PRESENTER_ROOT, ".ready-lipsync"));
const cloneReady = () => Boolean(PRESENTER_ROOT) && existsSync(join(PRESENTER_ROOT, ".ready-voice"));
// Lip-sync and look preparation stop by this point of the run, so it ends
// within the workflow's time limit and a post is never left half made.
const PRESENTER_DEADLINE = RUN_STARTED + (Number(process.env.PRESENTER_RUN_MINUTES ?? "185") || 185) * 60_000;

// Runs a presenter step (presenter.py) and returns its result line (JSON).
// Its log (counts and timings only) is kept in a file and its last lines
// printed, so the reason for a failure is known.
function runPresenter(args: string[], dir: string, what: string): Record<string, unknown> {
  const timeout = PRESENTER_DEADLINE - Date.now();
  if (timeout < 5 * 60_000) throw new Error(`not enough time left in this run for ${what}`);
  const logPath = join(dir, `${what.replace(/\W+/g, "-")}.log`);
  const fd = openSync(logPath, "w");
  let run;
  try {
    run = spawnSync(presenterPython("lipsync"), [join(PRESENTER_DIR, "presenter.py"), ...args], { stdio: ["ignore", "pipe", fd], encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout });
  } finally {
    closeSync(fd);
  }
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split(/\r?\n/).filter(Boolean) : [];
  for (const line of log.slice(-6)) console.log(`  ${what}: ${line.slice(0, 200)}`);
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

// Synthesizes the voiceover to a wav with whichever offline engine is set up
// (Kokoro preferred), and returns which engine ran. Throws on failure.
//
// The words are recorded part by part, so the exact length of each is known:
// the scenes of a script (planned here exactly as the app plans them from the
// same words), or the lines given, as for a narration over footage.
async function synthOffline(job: VoiceJob, outWav: string, lines?: string[]): Promise<{ engine: string; sceneSeconds: number[] | null }> {
  const parts = (lines ?? planScenes(job.script).map((scene) => scene.narration)).map((part) => piperText(part)); // generic markup stripper, fine for every engine
  const partsInput = JSON.stringify(parts);
  const text = lines ? parts.join(" ") : piperText(job.script);
  const wanted = job.voice ? voiceEngine(job.voice.spec) : "kokoro";
  if (wanted === "clone" && job.voice) {
    // The owner's cloned voice, for a presenter video. If it cannot record,
    // the narrator chosen in Settings reads it (and the video is then made
    // without the presenter, as its voice is not the owner's).
    try {
      if (!cloneReady()) throw new Error("the cloned voice is not set up in this run");
      if (!job.voice.cloneAssetId) throw new Error("no recording of your voice is chosen in Settings → Presenter");
      const raw = `${outWav}.clone-source`;
      const ref = `${outWav}.clone-ref.wav`;
      await downloadAsset(job.voice.cloneAssetId, raw);
      // Twenty seconds of the recording, one channel, as the model reads it.
      ffmpegOrThrow(["-y", "-hide_banner", "-t", "20", "-i", raw, "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", ref], "reading your voice recording");
      const run = spawnSync(presenterPython("voice"), [join(PRESENTER_DIR, "voice.py"), "--models", join(PRESENTER_ROOT, "chatterbox-turbo"), "--ref", ref, "--out", outWav], {
        input: partsInput,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 60 * 60_000,
      });
      rmSync(raw, { force: true });
      rmSync(ref, { force: true });
      if (run.status !== 0) throw new Error((run.stderr ?? "").trim().split(/\r?\n/).pop()?.slice(0, 300) || `it exited ${run.status ?? run.signal}`);
      const line = (run.stderr ?? "").trim().split(/\r?\n/).filter((l) => l.startsWith("cloned voice:")).pop();
      if (line) console.log(line);
      return { engine: "clone", sceneSeconds: parseSceneSeconds(run.stdout ?? "", parts.length) };
    } catch (error) {
      console.error(`your cloned voice could not record (${error instanceof Error ? error.message : "failed"}); the narrator reads it, and the video is made without the presenter`);
      return synthOffline({ ...job, voice: job.voice.fallback ?? undefined }, outWav, lines);
    }
  }
  if (wanted === "edge" && edgeReady() && job.voice) {
    // A Microsoft voice. If the service cannot record it, the built-in voice does.
    const voice = job.voice.spec.slice("edge:".length);
    const run = spawnSync(PYTHON_BIN, [EDGE_SCRIPT, "--voice", voice, "--speed", String(job.voice.speed ?? 1), "--segments", "--out", outWav], { input: partsInput, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
    if (run.status === 0) return { engine: `microsoft, ${voice}`, sceneSeconds: parseSceneSeconds(run.stdout ?? "", parts.length) };
    console.error(`the Microsoft voice could not record (${(run.stderr ?? "").trim().split(/\r?\n/).pop()?.slice(0, 300) ?? "it exited with an error"}); using the built-in voice`);
  }
  if (wanted === "indus" && indusReady()) {
    // The Hindi and Hinglish voice. If it cannot record, the built-in Hindi voice does.
    const run = spawnSync(PYTHON_BIN, [INDUS_SCRIPT, "--model-dir", INDUS_DIR, "--segments", "--out", outWav], { input: partsInput, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (run.status === 0) return { engine: "indus, inaya", sceneSeconds: parseSceneSeconds(run.stdout ?? "", parts.length) };
    console.error(`the Hindi and Hinglish voice could not record (${(run.stderr ?? "").trim().split(/\r?\n/).pop()?.slice(0, 300) ?? "it exited with an error"}); using the built-in voice`);
  }
  const wantsPocket = wanted === "pocket";
  if (wantsPocket && pocketReady() && job.voice) {
    // The second engine: one of its own voices, or the owner's voice copied
    // from their recording. If it cannot record, the built-in voice does.
    try {
      let voice = job.voice.spec.slice("pocket:".length);
      if (job.voice.spec === OWN_VOICE_SPEC) {
        if (!job.voice.cloneAssetId) throw new Error("no recording of your voice has been chosen in Settings");
        if (!process.env.HF_TOKEN) throw new Error("the HF_TOKEN secret is not set, which copying a voice needs");
        const raw = `${outWav}.own-source`;
        await downloadAsset(job.voice.cloneAssetId, raw);
        voice = `${outWav}.own.wav`;
        // At most half a minute, one channel, as the engine expects.
        ffmpegOrThrow(["-y", "-hide_banner", "-t", "30", "-i", raw, "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", voice], "reading your voice recording");
      }
      const run = spawnSync(PYTHON_BIN, [POCKET_SCRIPT, "--voice", voice, "--segments", "--out", outWav], {
        input: partsInput,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, ...(POCKET_HF_HOME ? { HF_HOME: POCKET_HF_HOME } : {}) },
      });
      if (run.status !== 0) throw new Error((run.stderr ?? "").trim().split(/\r?\n/).pop()?.slice(0, 300) ?? "it exited with an error");
      return { engine: job.voice.spec === OWN_VOICE_SPEC ? "pocket, your own voice" : `pocket, ${voice}`, sceneSeconds: parseSceneSeconds(run.stdout ?? "", parts.length) };
    } catch (error) {
      console.error(`the second voice engine could not record (${error instanceof Error ? error.message : "failed"}); using the built-in voice`);
    }
  }
  if (kokoroReady()) {
    // Each part is recorded on its own, so its exact length is known and the
    // pictures and captions can follow the voice.
    const record = (voice: string, lang: string, speed: number) =>
      spawnSync(PYTHON_BIN, kokoroArgs({ script: KOKORO_SCRIPT, model: KOKORO_MODEL, voices: KOKORO_VOICES, voice, lang, out: outWav, segments: true, speed }), { input: partsInput, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

    // First the voice chosen in Settings; if it cannot be recorded, the
    // engine's standard voice for the language, so the post still gets a voice.
    const standard = STANDARD_VOICE[voiceLanguage(job.language)];
    const fromEnv = { spec: kokoroVoiceFor(job.language, { en: KOKORO_VOICE_EN, hi: KOKORO_VOICE_HI }), lang: kokoroLangCode(job.language), speed: 1 };
    // A voice of another engine that could not be used falls to the standard voice.
    const chosen = wanted !== "kokoro" ? { ...standard, speed: 1 } : job.voice && isVoiceSpec(job.voice.spec) ? job.voice : fromEnv;
    let run = record(chosen.spec, chosen.lang, chosen.speed);
    let engine = `kokoro, ${chosen.spec}`;
    if (run.status !== 0 && (chosen.spec !== standard.spec || chosen.lang !== standard.lang)) {
      console.error(`voice ${chosen.spec} could not be recorded (${(run.stderr ?? "").slice(-200).trim()}); using the standard voice`);
      run = record(standard.spec, standard.lang, 1);
      engine = `kokoro, ${standard.spec} (standard voice)`;
    }
    if (run.status === 0) return { engine, sceneSeconds: parseSceneSeconds(run.stdout ?? "", parts.length) };
    // Both failed: a second engine takes over when it is installed.
    if (!piperReady()) throw new Error(`kokoro exited ${run.status}: ${(run.stderr ?? "").slice(-400)}`);
    console.error(`kokoro could not record (${(run.stderr ?? "").slice(-200).trim()}); using Piper`);
  }
  const model = piperModelFor(job.language, {
    en: existsSync(PIPER_VOICE_EN) ? PIPER_VOICE_EN : null,
    hi: existsSync(PIPER_VOICE_HI) ? PIPER_VOICE_HI : null,
  });
  if (!model) throw new Error(`No offline voice model configured for ${job.language}.`);
  const run = spawnSync(PYTHON_BIN, ["-m", "piper", ...piperArgs(model, outWav)], { input: text, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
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
// Free stock photographs stand in when an AI picture cannot be had. The app
// searches the libraries (it holds the Pexels and Pixabay keys and keeps each
// answer for a day); when the app cannot be reached, the worker asks the
// keyless libraries itself, and Pexels when its key is set here.
const STOCK: StockOptions = { pexelsKey: process.env.PEXELS_API_KEY || undefined, pixabayKey: process.env.PIXABAY_API_KEY || undefined, openverse: process.env.STOCK_PHOTOS !== "off", wikimedia: process.env.STOCK_PHOTOS !== "off" };
const COVERR_KEY = process.env.COVERR_API_KEY || undefined;
// Searches already made in this run, so a subject is looked up once.
const stockFound = new Map<string, StockPhoto[]>();
// Whether a library asked to slow down during this video: then the video is
// tried again within the hour instead of waiting for the next day.
let stockBusy = false;
// The Brand Kit's blocked visual words for the video being made: every stock
// clip and photo whose description touches one is never used, and searches
// and AI picture prompts that touch one are replaced by neutral ones.
let BLOCKED: string[] = [];
// Whether the video being made is landscape (a long YouTube video): its
// stock clips and photos are then searched wide instead of vertical.
let WIDE = false;
const shapeParam = () => (WIDE ? "&shape=wide" : "");
const shapeKey = (query: string) => `${WIDE ? "wide:" : ""}${query}`;

async function findStock(query: string): Promise<StockPhoto[]> {
  let search: StockSearch | null = null;
  try {
    const res = await fetch(`${APP_URL}/api/render/stock?q=${encodeURIComponent(query)}${shapeParam()}`, { headers: { Authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(60_000) });
    if (res.ok) search = (await res.json()) as StockSearch;
  } catch {
    // The worker searches itself below.
  }
  if (!search || search.photos.length === 0) {
    const own = await searchStockDetailed(query, { ...STOCK, wide: WIDE });
    search = search ? { photos: own.photos, reports: [...search.reports, ...own.reports] } : own;
  }
  console.log(`stock search "${query}": ${stockReportLine(search.reports)}`);
  if (search.photos.length === 0 && stockWasBusy(search.reports)) stockBusy = true;
  // Only the libraries' own picture addresses are downloaded, and only
  // pictures within the Brand Kit's visual rules.
  const allowed = allowedVisuals(search.photos.filter((photo) => isStockUrl(photo.url)), BLOCKED);
  if (allowed.length < search.photos.length) console.log(`visual rules: ${search.photos.length - allowed.length} photo(s) left out for "${query}"`);
  return allowed;
}

// A stock photograph for a scene: searched by what the scene shows, never one
// already used in this video. Returns null when nothing suitable is found.
async function makeStockImage(dir: string, index: number, caption: string, used: Set<string>): Promise<{ path: string; credit: string } | null> {
  if (!stockAvailable(STOCK)) return null;
  // The scene's own topic first, then a general one if that finds nothing new.
  for (const query of stockQueries(caption, index).map((q, n) => safeQuery(q, BLOCKED, index + n))) {
    if (!stockFound.has(shapeKey(query))) stockFound.set(shapeKey(query), await findStock(query));
    const photo = pickStock(stockFound.get(shapeKey(query)) ?? [], used, index);
    if (!photo) continue;
    try {
      const { bytes, extension } = await downloadStock(photo);
      const path = join(dir, `scene${index}.${extension}`);
      writeFileSync(path, Buffer.from(bytes));
      used.add(photo.id);
      return { path, credit: photo.credit };
    } catch (error) {
      // That photograph could not be fetched: it is not offered again, and the next search is tried.
      used.add(photo.id);
      console.error(`stock photo scene ${index}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return null;
}

// The stock clip library of the brand whose video is being made: clips from
// its kept videos, offered first when they suit a scene's search.
let LIBRARY: LibraryClip[] = [];

// A library clip from Coverr has no lasting address (its link changes daily):
// today's is asked for, through the app (which holds the key) or directly.
async function freshClipUrl(clip: StockVideo): Promise<string> {
  if (clip.url) return clip.url;
  if (clip.source !== "coverr") return "";
  try {
    const res = await fetch(`${APP_URL}/api/render/stock?type=clip&id=${encodeURIComponent(clip.id)}`, { headers: { Authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(20_000) });
    const url = res.ok ? (((await res.json().catch(() => null)) as { url?: string } | null)?.url ?? "") : "";
    if (url) return url;
    const direct = coverrVideoUrl(clip.id);
    if (COVERR_KEY && direct) {
      const own = await fetch(direct, { headers: { "x-api-key": COVERR_KEY }, signal: AbortSignal.timeout(20_000) });
      if (own.ok) return parseCoverrVideos({ hits: [await own.json()] })[0]?.url ?? "";
    }
  } catch {
    // The next clip is tried instead.
  }
  return "";
}

// Real stock footage for a scene (Pexels): the app searches with its key when
// it has one, else the worker with its own. Never a clip already used in this
// video; the smallest sharp vertical file is downloaded (at most 80 MB).
const videoFound = new Map<string, StockVideo[]>();
async function findStockVideos(query: string): Promise<StockVideo[]> {
  let videos: StockVideo[] = [];
  // The app searches with its keys and keeps each answer for a day (as
  // Pixabay requires). Only when it cannot be reached does the worker ask
  // the libraries itself, with its own copies of the keys.
  let appAnswered = false;
  try {
    const res = await fetch(`${APP_URL}/api/render/stock?type=video&q=${encodeURIComponent(query)}${shapeParam()}`, { headers: { Authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(30_000) });
    if (res.ok) {
      const body = (await res.json()) as { videos?: StockVideo[]; note?: string };
      videos = body.videos ?? [];
      appAnswered = !body.note;
    }
  } catch {
    // The worker searches itself below.
  }
  const ask = async (url: string, headers: Record<string, string>, parse: (json: unknown) => StockVideo[]) => {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      return res.ok ? parse(await res.json()) : [];
    } catch {
      return [];
    }
  };
  if (videos.length === 0 && !appAnswered) {
    if (STOCK.pexelsKey) videos.push(...(await ask(pexelsVideoSearchUrl(query, WIDE), { Authorization: STOCK.pexelsKey }, (json) => parsePexelsVideos(json, WIDE))));
    if (STOCK.pixabayKey) videos.push(...(await ask(pixabayVideoSearchUrl(query, STOCK.pixabayKey), {}, (json) => parsePixabayVideos(json, WIDE))));
    if (COVERR_KEY) videos.push(...(await ask(coverrVideoSearchUrl(query), { "x-api-key": COVERR_KEY }, (json) => parseCoverrVideos(json, WIDE))));
  }
  const allowed = allowedVisuals(videos.filter((v) => isStockVideoUrl(v.url)), BLOCKED);
  console.log(`stock video search "${query}": ${videos.length} clip(s)${allowed.length < videos.length ? `, ${videos.length - allowed.length} left out by the visual rules` : ""}`);
  // Clips from the library that suit this search come first (proven in a kept video).
  const saved = allowedVisuals(matchLibrary(LIBRARY, query, new Set(), WIDE), BLOCKED);
  if (saved.length > 0) console.log(`clip library: ${saved.length} saved clip(s) suit "${query}"`);
  const savedIds = new Set(saved.map((v) => v.id));
  return [...saved, ...allowed.filter((v) => !savedIds.has(v.id))];
}

// Coverr asks to be told when one of its clips is used (through the app,
// which holds the key; directly when the worker has its own copy).
async function tellCoverr(clipId: string): Promise<void> {
  try {
    const res = await fetch(`${APP_URL}/api/render/stock?type=track&id=${encodeURIComponent(clipId)}`, { headers: { Authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(15_000) });
    const told = res.ok && ((await res.json().catch(() => null)) as { ok?: boolean } | null)?.ok === true;
    const url = coverrDownloadUrl(clipId);
    if (!told && COVERR_KEY && url) await fetch(url, { method: "PATCH", headers: { "x-api-key": COVERR_KEY }, signal: AbortSignal.timeout(15_000) });
  } catch {
    // Not telling Coverr never stops the video.
  }
}

async function makeStockVideo(dir: string, index: number, query: string, seconds: number, used: Set<string>): Promise<{ path: string; credit: string; clip: StockVideo } | null> {
  if (!videoFound.has(shapeKey(query))) videoFound.set(shapeKey(query), await findStockVideos(query));
  for (let attempt = 0; attempt < 2; attempt++) {
    const clip = pickStockVideo(videoFound.get(shapeKey(query)) ?? [], used, seconds);
    if (!clip) return null;
    used.add(clip.id);
    try {
      const url = await freshClipUrl(clip);
      if (!url || !isStockVideoUrl(url)) throw new Error("no address for this clip today");
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const size = Number(res.headers.get("content-length") ?? 0);
      if (size > 80 * 1024 * 1024) throw new Error("clip too large");
      const path = join(dir, `scene${index}.mp4`);
      writeFileSync(path, Buffer.from(await res.arrayBuffer()));
      if (clip.source === "coverr") await tellCoverr(clip.id);
      return { path, credit: clip.credit, clip: { ...clip, url } };
    } catch (error) {
      console.error(`stock video scene ${index}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return null;
}

// The white board behind whiteboard scenes: a one-second still clip (a clip,
// not a picture, so it is not slowly zoomed), made once per video.
function boardPaper(dir: string): string {
  const path = join(dir, "whiteboard.mp4");
  if (!existsSync(path)) {
    ffmpegOrThrow(["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=0x${WHITEBOARD_PAPER.slice(1)}:s=1080x1920:r=30:d=1`, "-vf", "noise=alls=3:allf=u,vignette=angle=PI/9,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", path], "drawing the white board");
  }
  return path;
}

async function makeSceneImage(dir: string, index: number, caption: string, imageStyle = ""): Promise<string> {
  const ask = (prompt: string) => generateImage({ accountId: CF_ACCOUNT_ID, token: CF_API_TOKEN, model: CF_IMAGE_MODEL, prompt: withImageStyle(safePicturePrompt(prompt, BLOCKED), imageStyle) });
  let bytes: Uint8Array;
  try {
    bytes = await ask(imagePrompt(caption, { index }));
  } catch (error) {
    // "No more today" will be the answer to every request: asking again only wastes one.
    if (isPictureLimit(error instanceof Error ? error.message : "")) throw error;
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

// The app answers with a short-lived signed link to the file in storage
// (Backblaze B2 or Supabase), followed here without the app's secret, so the
// file comes straight from the storage; Drive and Box files come through the
// app itself.
// Each file is read from the storage once per run: the logo, the music, a
// voiceover or an attached clip used by several scenes (or several videos in
// this run) is copied from the first download. Every read counts against the
// storage's daily download allowance (1 GB a day on Backblaze B2's free plan).
// Kept for this run only; nothing is stored between runs.
const ASSET_CACHE_DIR = mkdtempSync(join(tmpdir(), "asset-cache-"));
const assetCache = new Map<string, string>();
let assetReads = 0;
let assetReuses = 0;

async function downloadAsset(id: string, dest: string): Promise<void> {
  const cached = assetCache.get(id);
  if (cached && existsSync(cached)) {
    copyFileSync(cached, dest);
    assetReuses += 1;
    return;
  }
  await fetchAsset(id, dest);
  assetReads += 1;
  const keep = join(ASSET_CACHE_DIR, id.replace(/[^\w-]/g, ""));
  try {
    copyFileSync(dest, keep);
    assetCache.set(id, keep);
  } catch {
    // Not kept: the next use downloads it again.
  }
}

async function fetchAsset(id: string, dest: string, purpose: "render" | "background" = "render"): Promise<void> {
  let res = await fetch(`${APP_URL}/api/render/asset/${id}${purpose === "background" ? "?for=background" : ""}`, { headers: auth, redirect: "manual" });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) res = await fetch(location);
  if (!res.ok) {
    // The storage's own words (e.g. Backblaze's "download bandwidth or
    // transaction cap exceeded"), so a daily cap is told from a failure.
    const said = (await res.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    throw new Error(`asset ${id}: HTTP ${res.status} ${said}`.trim());
  }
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

// Uploads a file to storage, trying again on a fresh connection when the
// network drops (storage can close a kept-alive connection between uploads,
// which shows up as "fetch failed"). A storage refusal (HTTP 4xx) is final.
async function putWithRetry(url: string, init: { method: string; headers: Record<string, string>; body: Buffer | Uint8Array }, tries = 3): Promise<Response> {
  let last: unknown = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetch(url, { ...init, body: init.body as unknown as BodyInit, signal: AbortSignal.timeout(180_000) });
      if (res.status >= 500 && attempt < tries) {
        last = new Error(`HTTP ${res.status}`);
      } else {
        return res;
      }
    } catch (error) {
      last = error;
      const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
      console.error(`upload attempt ${attempt} failed: ${error instanceof Error ? error.message : "error"}${cause ? ` (${cause.code ?? ""} ${cause.message ?? ""})` : ""}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
  }
  const cause = (last as { cause?: { code?: string; message?: string } })?.cause;
  throw new Error(`${last instanceof Error ? last.message : "upload failed"}${cause ? ` (${[cause.code, cause.message].filter(Boolean).join(" ")})` : ""} after ${tries} tries`);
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
    const { engine, sceneSeconds } = await synthOffline(job, wav, job.parts && job.parts.length > 0 ? job.parts : undefined);

    const enc = spawnSync("ffmpeg", wavToMp3Args(wav, mp3), { encoding: "utf8" });
    if (enc.status !== 0) throw new Error(`mp3 encode failed: ${(enc.stderr ?? "").slice(-300)}`);

    const bytes = readFileSync(mp3);
    const put = await putWithRetry(job.output.url, { method: job.output.method, headers: job.output.headers, body: bytes });
    if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);

    await voiceComplete({
      contentId: job.contentId,
      ok: true,
      storage_path: job.output.storage_path,
      storage_target_id: job.output.storage_target_id,
      size: statSync(mp3).size,
      seconds: probeSeconds(mp3),
      sceneSeconds,
      // The owner's cloned voice is marked, so the video gets the presenter.
      engine: engine === "clone" ? "clone" : undefined,
    });
    console.log(`voiced ${job.contentId} (${engine === "clone" ? "your cloned voice" : `built-in voice: ${engine}`})`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "offline voice failed";
    console.error(`voice ${job.contentId} failed: ${message}`);
    await voiceComplete({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Videos not built in this run because the free picture allowance was used up.
let videosWaitingForPictures = 0;

async function renderJob(job: RenderJob): Promise<void> {
  BLOCKED = visualTerms(job.blockedVisuals ?? []);
  WIDE = job.frame.width > job.frame.height;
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
    // A list board stays on screen while the voice goes through its points,
    // each point written as it is said (board-timing.ts).
    const spanned = spanListBoards(fitScenesToAudio(job.scenes, voiceSeconds));
    const scenes = spanned.scenes;
    if (spanned.cues.size > 0) console.log(`list boards kept on screen through their points: ${spanned.cues.size}`);
    console.log(`voice ${voiceSeconds.toFixed(1)} s, planned ${plannedSeconds.toFixed(1)} s, video ${scenes.reduce((sum, s) => sum + s.seconds, 0).toFixed(1)} s`);

    const scenePaths: (string | null)[] = [];
    const sceneKinds: ("image" | "video" | null)[] = [];
    const captionFiles: (string | null)[] = [];
    // What each scene shows, for the post: the owner's media, an AI picture, or nothing.
    const scenePictures: ScenePicture[] = [];
    // Who made each stock photograph, for the post's page.
    const sceneCredits: string[] = [];
    // Clips blocked by the owner or used in the latest videos are never picked.
    const usedStock = new Set<string>(job.clips?.avoid ?? []);
    LIBRARY = job.clips?.library ?? [];
    // Which stock clip each scene used, for the clip library.
    const sceneClips: (Record<string, unknown> | null)[] = scenes.map(() => null);
    // Explainer boards, drawn into the caption file at their scenes' times.
    const boards: { index: number; board: Board; style: "whiteboard" | "dark" }[] = [];
    stockBusy = false;
    // A job from an older server says nothing about pictures: build anyway, as before.
    const pictureRule = job.pictures ?? "optional";
    // Set when the picture service says its free allowance for today is used up.
    let picturesUsedUp = "";
    let picturesProblem = "";
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (scene.mediaAssetId && scene.mediaKind) {
        // The owner's own clip/image for this scene.
        const p = join(dir, `scene${i}.media`);
        await downloadAsset(scene.mediaAssetId, p);
        scenePaths.push(p);
        sceneKinds.push(scene.mediaKind);
        scenePictures.push("own");
        sceneCredits.push("");
      } else if (scene.visual?.kind === "board") {
        // A teacher-style explainer. Handwritten on a white board (the topic's
        // style, never on the opening scene); the dark board when that is the
        // style or the whiteboard cannot be drawn, so a video never fails on it.
        // With the owner as presenter, the dark board, which keeps above
        // their circle (the white board fills the frame and would run under it).
        const board = scene.visual.board;
        let whiteboard = job.boardStyle !== "dark" && !job.presenter && i > 0 && job.frame.width === 1080 && job.frame.height === 1920;
        if (whiteboard) {
          try {
            whiteboard = whiteboardEvents(board, { start: 0, end: 5, theme: whiteboardTheme({ accent: job.colors.accent }) }).length > 0;
          } catch (error) {
            console.error(`whiteboard scene ${i}: ${error instanceof Error ? error.message : "failed"}; the dark board is used`);
            whiteboard = false;
          }
        }
        let paper: string | null = null;
        if (whiteboard) {
          try {
            paper = boardPaper(dir);
          } catch (error) {
            console.error(`white board for scene ${i}: ${error instanceof Error ? error.message : "failed"}; the dark board is used`);
          }
        }
        scenePaths.push(paper);
        sceneKinds.push(paper ? "video" : null);
        scenePictures.push("board");
        sceneCredits.push("");
        boards.push({ index: i, board, style: paper ? "whiteboard" : "dark" });
      } else if (pictureRule === "skip") {
        scenePaths.push(null);
        sceneKinds.push(null);
        scenePictures.push("none");
        sceneCredits.push("");
        picturesProblem = "built without pictures, as you asked";
      } else {
        // No media of the owner's: real stock footage of what the scene shows;
        // else an AI picture of it; else a free stock photograph.
        const query = scene.visual?.kind === "footage" ? safeQuery(scene.visual.query, BLOCKED, i) : "";
        let path: string | null = null;
        let kind: ScenePicture = "none";
        let credit = "";
        let isVideo = false;
        if (query) {
          try {
            const clip = await makeStockVideo(dir, i, query, scene.seconds, usedStock);
            if (clip) {
              path = clip.path;
              kind = "footage";
              credit = clip.credit;
              isVideo = true;
              sceneClips[i] = { ...clip.clip, query };
            }
          } catch (error) {
            console.error(`stock video scene ${i}: ${error instanceof Error ? error.message : "failed"}`);
          }
        }
        if (!path && imageGenReady() && !picturesUsedUp) {
          try {
            path = await makeSceneImage(dir, i, query ? `${query}. ${scene.caption}` : scene.caption, job.imageStyle ?? "");
            kind = "ai";
          } catch (error) {
            const message = error instanceof Error ? error.message : "failed";
            console.error(`image gen scene ${i}: ${message}`);
            if (isPictureLimit(message)) picturesUsedUp = message;
            picturesProblem = message;
          }
        } else if (!path && !imageGenReady()) {
          picturesProblem = "AI pictures are not set up on the worker (the CF_ACCOUNT_ID and CF_API_TOKEN secrets)";
        }
        if (!path) {
          try {
            const stock = await makeStockImage(dir, i, query || scene.caption, usedStock);
            if (stock) {
              path = stock.path;
              kind = "stock";
              credit = stock.credit;
            }
          } catch (error) {
            console.error(`stock photo scene ${i}: ${error instanceof Error ? error.message : "failed"}`);
          }
        }
        // With today's allowance gone and no stock photograph either, the
        // video would have plain backgrounds. Unless it has waited long
        // enough already, it waits for the allowance to renew.
        if (!path && picturesUsedUp && pictureRule === "wait" && !scenePictures.includes("stock") && !scenePictures.includes("footage")) {
          console.log(`render ${job.contentId}: the free picture allowance is used up and no stock photograph was found; ${stockBusy ? "the photo libraries asked to slow down, so it is tried again within the hour" : "the video waits for the allowance to renew"}`);
          await complete({ contentId: job.contentId, ok: false, waitForPictures: true, stockBusy, waited: job.picturesWaited ?? 0, error: picturesUsedUp });
          videosWaitingForPictures++;
          return;
        }
        scenePaths.push(path);
        sceneKinds.push(path ? (isVideo ? "video" : "image") : null);
        scenePictures.push(kind);
        sceneCredits.push(credit);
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
        // A slide the worker actually has is shown whole.
        fit: s.fit === "contain" && scenePaths[index] ? ("contain" as const) : undefined,
        // No dark caption band behind whiteboard scenes.
        bare: boards.some((b) => b.index === index && b.style === "whiteboard") && !job.captionsOnBoards ? true : undefined,
      })),
    };
    // A video made of slides carries no running captions: every slide already
    // shows its words, and captions would be drawn over them.
    const allSlides = spec.scenes.length > 0 && spec.scenes.every((scene) => scene.fit === "contain");
    // The pauses in the recorded voice: they time the captions and the punch-ins.
    const silences = voiceSilences(audioPath);
    const captionScenes = scenes.map((s) => ({ text: s.narration?.trim() || s.caption.replace(/\s+/g, " "), seconds: s.seconds }));
    const sceneStartsAt = scenes.reduce<number[]>((acc, s, i) => [...acc, i === 0 ? 0 : acc[i - 1] + scenes[i - 1].seconds], []);

    // Faster editing: footage and picture scenes cut into shorter shots, a
    // punch-in as the voice says each key word, a soft whoosh at each scene
    // change. Never on slides, boards or whiteboards.
    if (!allSlides) {
      spec.scenes.forEach((scene, i) => {
        if (scene.mediaKind === "video" && scenePaths[i]) scene.mediaSeconds = probeSeconds(scenePaths[i] as string) || null;
      });
      const zoomable = (i: number) => Boolean(spec.scenes[i]?.mediaUrl) && spec.scenes[i]?.fit !== "contain" && !spec.scenes[i]?.bare && !boards.some((b) => b.index === i);
      const words = timeWords(captionScenes, voiceSeconds > 0 ? VOICE_TAIL_SECONDS : 0, silences);
      const topic = topicWords([...(job.cover?.keys ?? []), job.cover?.line ?? ""]);
      const punches = punchIns(words, { sceneStarts: sceneStartsAt, sceneSeconds: scenes.map((s) => s.seconds), allowed: zoomable, topic, from: job.cover?.line ? TITLE_CARD.seconds + 0.2 : PACE.punchFrom });
      // Shorter cuts open the clip once per shot: kept to Shorts and Reels, so
      // a long video's single FFmpeg run does not open hundreds of inputs.
      spec.pace = { cuts: job.frame.height > job.frame.width && spec.scenes.length <= 30, punchIns: punches, whoosh: true };
      console.log(`render ${job.contentId}: faster editing with ${punches.length} punch-in(s) and ${Math.max(0, spec.scenes.length - 1)} scene change(s)`);
    }

    // Captions that keep time with the voice: a few words at a time, each
    // appearing as it is spoken, large and outlined on a dark band.
    const captionsAssPath = allSlides ? null : join(dir, "captions.ass");
    const coverTheme: CoverTheme = { accent: job.colors.accent, text: job.colors.text, font: CAPTION_FONT, hindiFont: CAPTION_FONT_HINDI };
    // The cover's words also open the video for its first seconds.
    const titleCard = (ass: string) => (job.cover?.line ? withTitleCard(ass, titleCardEvent(job.cover.line, coverTheme, job.frame, "Cap", job.cover.keys ?? [])) : ass);
    // Each board over its scene's time span (after the title card on the first scene).
    const sceneStarts = scenes.reduce<number[]>((acc, s, i) => [...acc, i === 0 ? 0 : acc[i - 1] + scenes[i - 1].seconds], []);
    // Running captions are left out over whiteboard scenes (unless the owner
    // turned them on): the board shows the key words.
    // A long video's chapter card already shows its title: no caption under it.
    const isChapterCard = (i: number) => boards.some((b) => b.index === i && b.board.type === "term" && /^chapter \d+$/i.test(b.board.term));
    // While the owner fills the frame for the hook, no board is drawn over
    // them and the spoken captions stay (set once the lip-sync is made).
    let hookEnd = 0;
    const inHook = (i: number) => hookEnd > 0 && sceneStarts[i] < hookEnd - 0.01;
    const withoutBoardCaptions = (ass: string) =>
      dropCaptionsDuring(ass, sceneWindows(scenes.map((s) => s.seconds), (i) => !inHook(i) && (isChapterCard(i) || (!job.captionsOnBoards && boards.some((b) => b.index === i && b.style === "whiteboard")))));
    const withBoards = (ass: string) => {
      const shown = boards.filter((b) => !inHook(b.index));
      if (shown.length === 0) return ass;
      const events = shown.flatMap(({ index, board, style }) => {
        const start = index === 0 && job.cover?.line ? Math.max(sceneStarts[0], TITLE_CARD.seconds + 0.1) : sceneStarts[index];
        const end = sceneStarts[index] + scenes[index].seconds;
        if (end - start <= 0.6) return [];
        // The moments the voice reaches each point, from the scene's start.
        const cues = (spanned.cues.get(index) ?? []).map((c) => (c === undefined ? undefined : Math.max(0, sceneStarts[index] + c - start)));
        return style === "whiteboard"
          ? whiteboardEvents(board, { start, end, theme: whiteboardTheme({ accent: job.colors.accent }), cues })
          : boardEvents(board, { start, end, frame: job.frame, theme: { accent: job.colors.accent, text: job.colors.text, font: CAPTION_FONT, hindiFont: CAPTION_FONT_HINDI }, cues, area: presenterPath ? PRESENTER_BOARD_AREA : undefined });
      });
      return `${ass.replace(/\s*$/, "")}\n${events.join("\n")}\n`;
    };
    // The owner as presenter: their look lip-synced to this voice (a few
    // seconds a frame), full screen for the hook and in a circle after it.
    // If it cannot be made, the video is made without it and the owner told.
    let presenterPath: string | null = null;
    let presenterReport: { lookId: string | null; problem: string | null } | null = null;
    if (job.presenter && !WIDE) {
      try {
        if (!lipsyncReady()) throw new Error("the presenter is not set up in this run");
        const hd = join(dir, "look.mp4");
        const data = join(dir, "look.npz");
        await downloadAsset(job.presenter.hdAssetId, hd);
        await downloadAsset(job.presenter.dataAssetId, data);
        const hook = hookSeconds(spec.scenes.map((scene) => scene.seconds));
        const videoSeconds = spec.scenes.reduce((sum, scene) => sum + Math.max(1, scene.seconds), 0);
        const out = join(dir, "presenter.mp4");
        const started = Date.now();
        const result = runPresenter(["lipsync", "--root", PRESENTER_ROOT, "--hd", hd, "--data", data, "--voice", audioPath, "--out", out, "--seconds", videoSeconds.toFixed(3), "--sharpen-until", hook.toFixed(3)], dir, "lip-sync");
        const circle = Array.isArray(result.circle) ? result.circle.map(Number) : [];
        if (circle.length !== 3 || !circle.every((n) => Number.isFinite(n) && n >= 0) || circle[2] < 16) throw new Error("the look's face position is missing");
        spec.presenter = { hookSeconds: hook, circle: job.presenter.circle, ring: job.presenter.ring, crop: { x: Math.round(circle[0]), y: Math.round(circle[1]), side: Math.round(circle[2]) } };
        presenterPath = out;
        hookEnd = hook;
        presenterReport = { lookId: job.presenter.lookId, problem: null };
        console.log(`render ${job.contentId}: presenter lip-synced (${result.frames ?? "?"} frames in ${Math.round((Date.now() - started) / 60_000)} min), full screen for ${hook.toFixed(1)} s`);
      } catch (error) {
        const problem = error instanceof Error ? error.message : "the lip-sync failed";
        console.error(`render ${job.contentId}: made without the presenter (${problem})`);
        presenterReport = { lookId: null, problem };
      }
    }

    // The cover's words open the video, except when the owner fills the
    // frame for the hook: the card would dim and cover their face.
    const openWith = (ass: string) => (presenterPath ? ass : titleCard(ass));
    if (captionsAssPath) writeFileSync(
      captionsAssPath,
      withBoards(openWith(withoutBoardCaptions(buildCaptions({
        width: job.frame.width,
        height: job.frame.height,
        scenes: captionScenes,
        tail: voiceSeconds > 0 ? VOICE_TAIL_SECONDS : 0,
        silences,
        textColor: job.colors.text,
        accentColor: job.colors.accent,
        font: CAPTION_FONT,
        hindiFont: CAPTION_FONT_HINDI,
      })))),
    );

    const outPath = join(dir, "out.mp4");
    const files: RenderFiles = { scenePaths, captionFiles, audioPath, watermarkPath, musicPath, fontPath: FONT, fontPathBold: FONT_BOLD, fontPathDevanagari: FONT_HINDI, captionsAssPath, captionFontsDir: existsSync(FONTS_DIR) ? FONTS_DIR : null, presenterPath, outPath };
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
    const put = await putWithRetry(job.output.url, { method: job.output.method, headers: job.output.headers, body: bytes });
    if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
    // The very same bytes go to the other storage account too (an upload
    // costs no downloads), with the file's fingerprints, so the app can prove
    // both stored copies are identical before it ever uses the second one.
    // The storage answers each upload with its own fingerprint of the bytes
    // it received (ETag): equal fingerprints prove the two copies identical.
    const fingerprint = { ...fingerprintOf(bytes), etag: etagOf(put) };
    const mirrored = job.mirror ? await uploadCopy(job.mirror, bytes, "video") : null;

    // The cover: drawn from the first picture, uploaded beside the video. A
    // cover that fails is only logged; the video is done either way.
    let cover: { storage_path: string; storage_target_id: string | null; size: number } | null = null;
    // A long (landscape) video gets a landscape thumbnail; a Short its vertical cover.
    const coverFrame = job.frame.width > job.frame.height ? THUMBNAIL_FRAME : COVER_FRAME;
    if (job.cover) {
      try {
        const coverPath = join(dir, "cover.jpg");
        let assPath: string | null = null;
        if (job.cover.line) {
          assPath = join(dir, "cover.ass");
          writeFileSync(assPath, coverAss(job.cover.line, coverTheme, { label: job.cover.label, keys: job.cover.keys ?? [], frame: coverFrame }));
        }
        const first = scenePaths[0] && sceneKinds[0] ? { path: scenePaths[0] as string, kind: sceneKinds[0] as "image" | "video", fit: spec.scenes[0]?.fit } : null;
        const watermark = job.watermark && watermarkPath ? { path: watermarkPath, position: job.watermark.position, scale: job.watermark.scale, opacity: job.watermark.opacity, margin: job.watermark.margin } : null;
        ffmpegOrThrow(coverArgs({ picture: first, assPath, fontsDir: existsSync(FONTS_DIR) ? FONTS_DIR : null, background: job.colors.background, watermark, outPath: coverPath, frame: coverFrame }), "drawing the cover");
        if (statSync(coverPath).size > COVER_MAX_BYTES) {
          const smaller = join(dir, "cover-small.jpg");
          ffmpegOrThrow(["-y", "-hide_banner", "-loglevel", "error", "-i", coverPath, "-q:v", "8", smaller], "making the cover smaller");
          renameSync(smaller, coverPath);
        }
        const coverPut = await putWithRetry(job.cover.output.url, { method: job.cover.output.method, headers: job.cover.output.headers, body: readFileSync(coverPath) });
        if (!coverPut.ok) throw new Error(`cover upload failed: HTTP ${coverPut.status}`);
        cover = { storage_path: job.cover.output.storage_path, storage_target_id: job.cover.output.storage_target_id, size: statSync(coverPath).size };
      } catch (error) {
        console.error(`cover for ${job.contentId}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }

    // Instagram Stories take at most 60 seconds: a longer vertical video is
    // also cut into parts, where one scene ends and the next begins, for the
    // Story. Parts that fail are only logged (the Story then shows the cover).
    let story: { storage_path: string; storage_target_id: string | null; size: number; seconds: number }[] = [];
    if (job.story?.outputs?.length && job.frame.height > job.frame.width) {
      try {
        const cuts = storyCuts(probeSeconds(outPath), sceneStarts);
        if (cuts.length >= 2 && cuts.length <= job.story.outputs.length) {
          for (const [i, [a, b]] of cuts.entries()) {
            const partPath = join(dir, `story-${i + 1}.mp4`);
            ffmpegOrThrow(storyPartArgs(outPath, a, b, partPath), `cutting Story part ${i + 1}`);
            const target = job.story.outputs[i];
            const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(partPath) });
            if (!put.ok) throw new Error(`Story part upload failed: HTTP ${put.status}`);
            story.push({ storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(partPath).size, seconds: Math.round((b - a) * 10) / 10 });
          }
        }
      } catch (error) {
        console.error(`story parts for ${job.contentId}: ${error instanceof Error ? error.message : "failed"}`);
        story = [];
      }
    }

    // A long (landscape) video's vertical teaser for Instagram: its opening,
    // up to where a scene ends before 55 seconds.
    let teaser: { storage_path: string; storage_target_id: string | null; size: number; seconds: number } | null = null;
    if (job.teaser && job.frame.width > job.frame.height) {
      try {
        const sceneEnds = sceneStarts.map((start, i) => start + scenes[i].seconds);
        teaser = await makeTeaser(outPath, sceneEnds, job.teaser.title, job.colors.accent, job.teaser.output, dir, job.teaserMirror ?? null);
      } catch (error) {
        console.error(`teaser for ${job.contentId}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }

    // A light copy for watching in the app (360p, about 3 MB for a Short),
    // so reviewing videos costs little of the storage's free downloads.
    let preview: { storage_path: string; storage_target_id: string | null; size: number } | null = null;
    if (job.preview) {
      try {
        preview = await makePreview(outPath, job.preview, dir, job.frame.width > job.frame.height);
      } catch (error) {
        console.error(`preview for ${job.contentId}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }

    const without = scenePictures.filter((p) => p === "none").length;
    await complete({
      contentId: job.contentId,
      ok: true,
      storage_path: job.output.storage_path,
      storage_target_id: job.output.storage_target_id,
      size: statSync(outPath).size,
      cover,
      story,
      teaser,
      scenePictures,
      sceneCredits,
      sceneClips,
      preview,
      fingerprint,
      mirror: mirrored,
      presenter: presenterReport,
      picturesProblem: without > 0 ? picturesProblem.slice(0, 300) : "",
      // What this worker can use, for the owner's to-do list in the app.
      capabilities: { stockVideoKey: Boolean(STOCK.pexelsKey || STOCK.pixabayKey || COVERR_KEY), aiPictures: imageGenReady(), aiPicturesUsedUp: Boolean(picturesUsedUp) },
    });
    console.log(`rendered ${job.contentId} (${statSync(outPath).size} bytes; ${scenePictures.filter((p) => p === "ai").length} AI pictures, ${scenePictures.filter((p) => p === "stock").length} stock photographs, ${scenePictures.filter((p) => p === "own").length} of your own, ${scenePictures.filter((p) => p === "board").length} explainer boards, ${scenePictures.filter((p) => p === "footage").length} stock video clips, ${without} scenes without a picture)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "render failed";
    console.error(`render ${job.contentId} failed: ${message}`);
    await complete({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ footage
// Editing the owner's own footage needs speech recognition, which the workflow
// installs only when footage is waiting.
const TRANSCRIBE_SCRIPT = process.env.TRANSCRIBE_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), "transcribe.py");
const WHISPER_MODEL = process.env.WHISPER_MODEL || "base";
// Only this much of a recording is listened to; a short does not need more.
const FOOTAGE_LISTEN_SECONDS = 20 * 60;
function footageReady(): boolean {
  return process.env.FOOTAGE_ENABLED === "1" && existsSync(TRANSCRIBE_SCRIPT);
}

async function footageClaim(): Promise<{ footageJob?: FootageJob; empty?: boolean; error?: string }> {
  const res = await fetch(`${APP_URL}/api/render/footage-claim`, { method: "POST", headers: auth });
  if (!res.ok) throw new Error(`footage-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { footageJob?: FootageJob; empty?: boolean; error?: string };
}

async function footageComplete(body: Record<string, unknown>): Promise<void> {
  const res = await post("/api/render/footage-complete", body);
  if (!res.ok) console.error(`footage-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

function ffmpegOrThrow(args: string[], what: string): string {
  const run = spawnSync("ffmpeg", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`${what}: ffmpeg exited ${run.status}: ${(run.stderr ?? "").slice(-500)}`);
  return run.stderr ?? "";
}

function hasSound(path: string): boolean {
  return spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path], { encoding: "utf8" }).stdout?.trim() === "audio";
}

// What was said in a recording, with the time of every word.
function listen(source: string, dir: string): HeardWord[] {
  const wav = join(dir, "speech.wav");
  ffmpegOrThrow(["-y", "-hide_banner", "-t", String(FOOTAGE_LISTEN_SECONDS), "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], "reading the sound");
  const run = spawnSync(PYTHON_BIN, [TRANSCRIBE_SCRIPT, "--audio", wav, "--model", WHISPER_MODEL], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`speech recognition failed: ${(run.stderr ?? "").slice(-400)}`);
  const line = (run.stdout ?? "").trim().split(/\r?\n/).pop() ?? "{}";
  return ((JSON.parse(line) as { words?: HeardWord[] }).words ?? []).filter((w) => typeof w.w === "string" && Number.isFinite(w.s) && Number.isFinite(w.e));
}

// The brand's watermark and music as local files (either may be absent).
async function brandFiles(dir: string, job: { watermark: FootageJob["watermark"]; musicAssetId: string | null; musicTrack?: string | null }): Promise<{ watermarkPath: string | null; musicPath: string | null }> {
  let watermarkPath: string | null = null;
  if (job.watermark) {
    watermarkPath = join(dir, "watermark.png");
    await downloadAsset(job.watermark.assetId, watermarkPath);
  }
  let musicPath: string | null = null;
  try {
    if (job.musicAssetId) {
      musicPath = join(dir, "music.mp3");
      await downloadAsset(job.musicAssetId, musicPath);
    } else if (job.musicTrack) {
      musicPath = await builtInMusic(job.musicTrack, dir);
    }
  } catch (error) {
    console.error(`music: ${error instanceof Error ? error.message : "failed"}`);
    musicPath = null; // a missing music bed must not fail the edit
  }
  return { watermarkPath, musicPath };
}

// Builds the finished vertical video from prepared scenes and one sound track,
// with the brand's watermark, music and (when given) captions, and checks it.
function finishVideo(dir: string, job: FootageJob, opts: { scenes: { seconds: number; path: string }[]; audioPath: string; captionsAssPath: string | null; watermarkPath: string | null; musicPath: string | null; musicVolume?: number }): string {
  const spec: RenderSpec = {
    width: job.frame.width,
    height: job.frame.height,
    fps: job.fps,
    backgroundColor: job.colors.background,
    accentColor: job.colors.accent,
    textColor: job.colors.text,
    headingFont: CAPTION_FONT,
    audioUrl: "",
    musicUrl: opts.musicPath ? "music" : null,
    musicVolume: opts.musicVolume,
    watermark: job.watermark ? { url: "", position: job.watermark.position, opacity: job.watermark.opacity, scale: job.watermark.scale, margin: job.watermark.margin } : null,
    scenes: opts.scenes.map((scene, index) => ({ index, caption: "", seconds: scene.seconds, mediaUrl: scene.path, mediaKind: "video" as const })),
  };
  const outPath = join(dir, "out.mp4");
  const files: RenderFiles = {
    scenePaths: opts.scenes.map((scene) => scene.path),
    captionFiles: opts.scenes.map(() => null),
    audioPath: opts.audioPath,
    watermarkPath: opts.watermarkPath,
    musicPath: opts.musicPath,
    fontPath: FONT,
    fontPathBold: FONT_BOLD,
    fontPathDevanagari: FONT_HINDI,
    captionsAssPath: opts.captionsAssPath,
    captionFontsDir: existsSync(FONTS_DIR) ? FONTS_DIR : null,
    outPath,
  };
  ffmpegOrThrow(buildFfmpegArgs(spec, files), "building the video");
  const dims = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", outPath], { encoding: "utf8" });
  const [w, h] = (dims.stdout ?? "").trim().split(",").map(Number);
  if (w !== spec.width || h !== spec.height) throw new Error(`render QC failed: expected ${spec.width}x${spec.height}, got ${w || "?"}x${h || "?"}`);
  if (!(probeSeconds(outPath) > 0)) throw new Error("render QC failed: output has no duration");
  if (!hasSound(outPath)) throw new Error("render QC failed: output has no audio track");
  return outPath;
}

async function upload(target: FootageJob["output"], path: string): Promise<{ storage_path: string; storage_target_id: string | null; size: number }> {
  const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(path) });
  if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
  return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(path).size };
}

// Someone talking: keep the sentences that make the strongest short, in the
// order they were said, and put the words on screen as they are spoken.
async function editTalk(dir: string, job: FootageJob, source: string, duration: number, words: HeardWord[]): Promise<Record<string, unknown>> {
  const sentences = toSentences(words);
  let plan: { keep?: number[]; by?: string; model?: string | null; note?: string; title?: string; caption?: string; hashtags?: string[]; flags?: Record<string, Flag[]> } = {};
  try {
    const res = await post("/api/render/footage-plan", { contentId: job.contentId, sentences: sentences.map(({ id, start, end, text }) => ({ id, start, end, text })) });
    if (res.ok) plan = (await res.json()) as typeof plan;
    else console.error(`footage-plan: HTTP ${res.status}`);
  } catch (error) {
    console.error(`footage-plan: ${error instanceof Error ? error.message : "failed"}`);
  }
  const flags = flagSentences(sentences);
  // The app's choice is used as given (it has been checked there); if the app
  // could not be reached, the same rules are applied here.
  const keep = Array.isArray(plan.keep) && plan.keep.length > 0 ? plan.keep : settlePlan(null, sentences, flags, { max: job.maxSeconds }).keep;
  const cuts = cutsFor(keep, sentences, duration);
  if (cuts.length === 0) throw new Error("Nothing in this footage could be kept: no complete sentence was heard. Record a little more, or check the sound.");

  const edited = join(dir, "edited.mov");
  ffmpegOrThrow(footageCutArgs({ input: source, cuts, width: job.frame.width, height: job.frame.height, fps: job.fps, out: edited }), "cutting the footage");
  const length = probeSeconds(edited);
  const captionsAssPath = join(dir, "captions.ass");
  writeFileSync(captionsAssPath, captionsAss({ width: job.frame.width, height: job.frame.height, chunks: chunkWords(editedWords(cuts, sentences)), textColor: job.colors.text, accentColor: job.colors.accent, font: CAPTION_FONT, hindiFont: CAPTION_FONT_HINDI }));

  const extras = await brandFiles(dir, job);
  const outPath = finishVideo(dir, job, { scenes: [{ seconds: length, path: edited }], audioPath: edited, captionsAssPath, ...extras });
  const uploaded = await upload(job.output, outPath);

  const byId = new Map(sentences.map((s) => [s.id, s]));
  const count = (flag: Flag) => sentences.filter((s) => flags.get(s.id)?.includes(flag)).length;
  const removed = [
    count("retake") > 0 ? `${count("retake")} repeated take${count("retake") === 1 ? "" : "s"}` : "",
    count("false_start") > 0 ? `${count("false_start")} false start${count("false_start") === 1 ? "" : "s"}` : "",
    count("meta") > 0 ? `${count("meta")} remark${count("meta") === 1 ? "" : "s"} about the recording` : "",
  ].filter(Boolean);
  const kept = cuts.flatMap((c) => c.ids).length;
  const summary =
    `Edited from “${job.sourceTitle}”: ${Math.round(duration)} seconds of footage cut to ${Math.round(length)} seconds in ${cuts.length} piece${cuts.length === 1 ? "" : "s"}. ` +
    `Kept ${kept} of ${sentences.length} sentences, chosen ${plan.by === "writer" ? `by the brand's writer${plan.model ? ` (${plan.model})` : ""}` : "by rule"}. ` +
    `${removed.length > 0 ? `Removed: ${removed.join(", ")}, and the pauses between sentences. ` : "Removed the pauses between sentences. "}` +
    `${plan.by === "writer" ? "" : (plan.note ?? "")}`.trim();
  console.log(`edited ${job.contentId}: ${duration.toFixed(1)} s -> ${length.toFixed(1)} s, ${cuts.length} pieces, kept ${kept}/${sentences.length} (${plan.by ?? "rules, app not reached"})`);
  return {
    mode: "talk",
    ...uploaded,
    seconds: length,
    sourceSeconds: duration,
    title: plan.title ?? "",
    hook: byId.get(cuts[0].ids[0])?.text ?? "",
    script: keptScript(cuts, sentences),
    caption: plan.caption ?? "",
    hashtags: plan.hashtags ?? [],
    scenes: cuts.map((c) => {
      const text = c.ids.map((id) => byId.get(id)?.text ?? "").join(" ");
      return { caption: text.split(/\s+/).slice(0, 8).join(" "), narration: text, seconds: Math.round((c.end - c.start) * 100) / 100 };
    }),
    summary,
  };
}

// A clip cut from footage, saved to the library.
type SavedClip = { index: number; path: string; length: number; thumb: string; uploaded: { storage_path: string; storage_target_id: string | null; size: number } };
type SeenFrame = { index: number; description: string; tags: string[] };

// Cuts footage into its separate shots and saves each as a clip for the
// library, with a small frame from its middle for an AI model to look at.
async function saveClips(dir: string, job: FootageJob, source: string, duration: number, longest?: number): Promise<SavedClip[]> {
  const detect = spawnSync("ffmpeg", ["-hide_banner", "-i", source, "-an", "-vf", "scale=320:-2,select='gt(scene,0.32)',showinfo", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const shots = clipsFor(parseSceneTimes(detect.stderr ?? ""), duration, { max: job.clipOutputs.length, ...(longest ? { longest } : {}) });
  if (shots.length === 0) throw new Error("This footage is too short to cut into clips. Upload at least a few seconds of video.");

  const clips: SavedClip[] = [];
  for (const [index, shot] of shots.entries()) {
    const path = join(dir, `clip${index}.mp4`);
    ffmpegOrThrow(clipArgs({ input: source, shot, out: path }), `saving clip ${index + 1}`);
    const length = probeSeconds(path);
    if (!(length > 0.5)) continue;
    const thumbPath = join(dir, `clip${index}.jpg`);
    const frame = spawnSync("ffmpeg", ["-y", "-hide_banner", "-ss", (length / 2).toFixed(2), "-i", path, "-frames:v", "1", "-vf", "scale=512:-2", "-q:v", "5", thumbPath], { encoding: "utf8" });
    const thumb = frame.status === 0 && existsSync(thumbPath) ? `data:image/jpeg;base64,${readFileSync(thumbPath).toString("base64")}` : "";
    const uploaded = await upload(job.clipOutputs[index], path);
    clips.push({ index: clips.length + 1, path, length, thumb, uploaded });
  }
  if (clips.length === 0) throw new Error("No clip could be saved from this footage.");
  return clips;
}

// The clips as the app records them. One that was already described (while a
// narration was being written) carries its description, so it is not looked at again.
function clipRecords(clips: SavedClip[], seen: Map<number, SeenFrame> = new Map()): Record<string, unknown>[] {
  return clips.map((clip) => {
    const known = seen.get(clip.index);
    return { ...clip.uploaded, seconds: Math.round(clip.length * 100) / 100, ...(known ? { description: known.description, tags: known.tags } : { thumb: clip.thumb }) };
  });
}

// Clips joined into a short montage with music and no words.
async function montage(dir: string, job: FootageJob, clips: SavedClip[], duration: number, opts: { why: string; seen?: Map<number, SeenFrame> }): Promise<Record<string, unknown>> {
  // Leave room for the dissolve into the next clip.
  const scenes = clips.map((clip) => ({ seconds: Math.max(1, Math.min(4.5, clip.length - 0.4)), path: clip.path }));
  const total = scenes.reduce((sum, s) => sum + s.seconds, 0);
  const silence = join(dir, "silence.wav");
  ffmpegOrThrow(["-y", "-hide_banner", "-f", "lavfi", "-t", total.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo", "-c:a", "pcm_s16le", silence], "preparing the sound");
  const extras = await brandFiles(dir, job);
  // With no voice, the music is the sound, so it plays at a normal level.
  const outPath = finishVideo(dir, job, { scenes, audioPath: silence, captionsAssPath: null, ...extras, musicVolume: 0.7 });
  const uploaded = await upload(job.output, outPath);
  console.log(`cut ${job.contentId}: ${duration.toFixed(1)} s of footage -> ${clips.length} clips, montage ${total.toFixed(1)} s`);
  return {
    mode: "clips",
    ...uploaded,
    seconds: total,
    sourceSeconds: duration,
    title: `A short from your footage: ${job.sourceTitle}`.slice(0, 190),
    script: "",
    caption: "",
    hashtags: [],
    scenes: scenes.map((s) => ({ caption: "", seconds: Math.round(s.seconds * 100) / 100 })),
    clips: clipRecords(clips, opts.seen),
    summary: `${opts.why} “${job.sourceTitle}” was cut into ${clips.length} clip${clips.length === 1 ? "" : "s"} (saved to the Media library for posts to use) and joined into a ${Math.round(total)}-second montage${extras.musicPath ? " with music" : ""}. Add a caption before approving.`.trim(),
  };
}

// Footage that is narrated: an AI model looks at a frame from every clip, the
// brand's writer turns what it saw and what the owner said about the video
// into one line per clip, the chosen voice reads the lines, and each clip is
// made to last as long as its line. The original sound is not used. If the
// words cannot be had or recorded, the clips become a montage with music, and
// the summary says why.
async function editNarrated(dir: string, job: FootageJob, source: string, duration: number): Promise<Record<string, unknown>> {
  const clips = await saveClips(dir, job, source, duration, NARRATION_CLIP_SECONDS);
  type Reply = { ok?: boolean; by?: string; model?: string | null; lines?: NarrationLine[]; title?: string; caption?: string; hashtags?: string[]; seen?: SeenFrame[]; note?: string; reason?: string };
  let reply: Reply = {};
  try {
    const res = await post("/api/render/footage-narrate", { contentId: job.contentId, sourceTitle: job.sourceTitle, clips: clips.map((clip) => ({ index: clip.index, seconds: Math.round(clip.length * 100) / 100, thumb: clip.thumb })) });
    reply = res.ok ? ((await res.json()) as Reply) : { ok: false, reason: `the app answered HTTP ${res.status} when asked for the words.` };
  } catch (error) {
    reply = { ok: false, reason: `the app could not be reached for the words (${error instanceof Error ? error.message : "failed"}).` };
  }
  const seen = new Map((reply.seen ?? []).filter((s) => Number.isInteger(s.index) && typeof s.description === "string").map((s) => [s.index, s]));
  const byIndex = new Map(clips.map((clip) => [clip.index, clip]));
  const lines = (reply.lines ?? []).filter((line) => byIndex.has(line.clip) && typeof line.text === "string" && line.text.trim() !== "");
  const instead = (reason: string) => montage(dir, job, clips, duration, { why: `A voiceover was wanted, but ${reason.replace(/\s+$/, "")} So this is a montage with music instead.`, seen });
  if (!reply.ok || lines.length === 0) return instead(reply.reason ?? "no words came back.");
  if (!offlineReady()) return instead("no voice was installed in this run of the worker.");

  // The voice reads the lines one by one, so the length of each is known.
  const wav = join(dir, "narration.wav");
  let engine = "";
  let sceneSeconds: number[] | null = null;
  try {
    ({ engine, sceneSeconds } = await synthOffline({ contentId: job.contentId, brandId: job.brandId, language: job.language, script: lines.map((line) => line.text).join(" "), voice: job.voice, output: job.output }, wav, lines.map((line) => line.text)));
  } catch (error) {
    return instead(`the voice could not record it (${error instanceof Error ? error.message.slice(0, 200) : "failed"}).`);
  }
  const voiceSeconds = probeSeconds(wav);
  if (!(voiceSeconds > 1)) return instead("the voice recorded nothing.");
  // When an engine cannot say how long each line took, the time is shared by length of line.
  const timed = fitScenesToAudio(lines.map((line, index) => ({ seconds: sceneSeconds?.[index] ?? estimateSeconds(line.text) })), voiceSeconds);

  const scenes: { seconds: number; path: string }[] = [];
  for (const [index, line] of lines.entries()) {
    const clip = byIndex.get(line.clip) as SavedClip;
    const path = join(dir, `scene${index}.mp4`);
    ffmpegOrThrow(narratedClipArgs({ input: clip.path, length: clip.length, need: timed[index].seconds, fps: job.fps, out: path }), `fitting clip ${line.clip} to its line`);
    scenes.push({ seconds: timed[index].seconds, path });
  }
  const captionsAssPath = join(dir, "captions.ass");
  writeFileSync(
    captionsAssPath,
    buildCaptions({
      width: job.frame.width,
      height: job.frame.height,
      scenes: lines.map((line, index) => ({ text: line.text, seconds: timed[index].seconds })),
      tail: VOICE_TAIL_SECONDS,
      silences: voiceSilences(wav),
      textColor: job.colors.text,
      accentColor: job.colors.accent,
      font: CAPTION_FONT,
      hindiFont: CAPTION_FONT_HINDI,
    }),
  );
  const extras = await brandFiles(dir, job);
  const outPath = finishVideo(dir, job, { scenes, audioPath: wav, captionsAssPath, ...extras });
  const uploaded = await upload(job.output, outPath);
  const total = probeSeconds(outPath);
  const wordCount = lines.reduce((sum, line) => sum + line.text.split(/\s+/).filter(Boolean).length, 0);
  const byOwner = reply.by === "owner";
  const summary =
    `Narrated from “${job.sourceTitle}”: ${Math.round(duration)} seconds of footage cut into ${clips.length} clip${clips.length === 1 ? "" : "s"}; ${lines.length} of them carry a voiceover of ${wordCount} words. ` +
    (byOwner ? "The words are yours, as you edited them. " : `The words were written by the brand's writer${reply.model ? ` (${reply.model})` : ""} from what an AI model saw in ${seen.size} of the clips and from what you said about the video. `) +
    `Read by the voice chosen in Settings (${engine}). The original sound is not used. ${reply.note ?? ""}`.trim();
  console.log(`narrated ${job.contentId}: ${duration.toFixed(1)} s of footage -> ${lines.length} lines over ${clips.length} clips, ${total.toFixed(1)} s (${engine}; words by ${reply.by ?? "writer"}${reply.model ? `, ${reply.model}` : ""}; ${seen.size} clips looked at)`);
  return {
    mode: "narrated",
    wordsBy: byOwner ? "owner" : "writer",
    ...uploaded,
    seconds: total,
    sourceSeconds: duration,
    title: reply.title ?? "",
    hook: lines[0].text,
    script: narrationScript(lines),
    caption: reply.caption ?? "",
    hashtags: reply.hashtags ?? [],
    scenes: lines.map((line, index) => ({ caption: line.text.split(/\s+/).slice(0, 8).join(" "), narration: line.text, seconds: timed[index].seconds, clip: line.clip })),
    clips: clipRecords(clips, seen),
    summary,
  };
}

async function runFootageJob(job: FootageJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "footage-"));
  try {
    const source = join(dir, "source.media");
    await downloadAsset(job.sourceAssetId, source);
    const duration = probeSeconds(source);
    if (!(duration > 1)) throw new Error("The footage could not be read as a video. Upload it again as an MP4 or MOV file.");
    const mode = job.mode ?? "auto";
    // The sound is only listened to when the owner's own voice might be kept.
    const words = (mode === "auto" || mode === "talk") && hasSound(source) ? listen(source, dir) : [];
    const edit = chooseEdit(mode, isTalk(words, Math.min(duration, FOOTAGE_LISTEN_SECONDS)));
    const result =
      edit === "talk"
        ? await editTalk(dir, job, source, duration, words)
        : edit === "narrate"
          ? await editNarrated(dir, job, source, duration)
          : await montage(dir, job, await saveClips(dir, job, source, duration), duration, { why: "" });
    await footageComplete({ contentId: job.contentId, ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The edit failed.";
    console.error(`footage ${job.contentId} failed: ${message}`);
    await footageComplete({ contentId: job.contentId, ok: false, error: message });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ slides
// Makes a long video's vertical Instagram teaser (teaser.ts) and uploads it.
// The light preview: the finished video at 360 pixels on its short side,
// about 0.45 Mbit/s, sound at 64 kbit/s.
async function makePreview(videoPath: string, target: { url: string; method: string; headers: Record<string, string>; storage_path: string; storage_target_id: string | null }, dir: string, wide: boolean): Promise<{ storage_path: string; storage_target_id: string | null; size: number }> {
  const previewPath = join(dir, "preview.mp4");
  ffmpegOrThrow(previewArgs(videoPath, previewPath, wide), "making the light preview");
  const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(previewPath) });
  if (!put.ok) throw new Error(`preview upload failed: HTTP ${put.status}`);
  return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(previewPath).size };
}

// A file's size and fingerprints (MD5, as the storage reports it, and SHA-256).
function fingerprintOf(bytes: Buffer): { size: number; md5: string; sha256: string } {
  return { size: bytes.length, md5: createHash("md5").update(bytes).digest("hex"), sha256: createHash("sha256").update(bytes).digest("hex") };
}

// The fingerprint a storage gives the bytes it received in an upload.
const etagOf = (res: Response): string => (res.headers.get("etag") ?? "").replace(/"/g, "").toLowerCase();

// Uploads the identical second copy; null (and the post simply keeps one
// copy) when the upload fails.
async function uploadCopy(target: { url: string; method: string; headers: Record<string, string>; storage_path: string; storage_target_id: string | null }, bytes: Buffer, what: string): Promise<{ storage_path: string; storage_target_id: string | null; size: number; etag: string } | null> {
  try {
    const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: bytes });
    if (!put.ok) throw new Error(`HTTP ${put.status}`);
    return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: bytes.length, etag: etagOf(put) };
  } catch (error) {
    console.error(`second copy of the ${what}: ${error instanceof Error ? error.message : "upload failed"}`);
    return null;
  }
}

async function makeTeaser(videoPath: string, sceneEnds: number[], title: string, accent: string, target: { url: string; method: string; headers: Record<string, string>; storage_path: string; storage_target_id: string | null }, dir: string, mirror: { url: string; method: string; headers: Record<string, string>; storage_path: string; storage_target_id: string | null } | null = null): Promise<{ storage_path: string; storage_target_id: string | null; size: number; seconds: number; fingerprint?: { size: number; md5: string; sha256: string; etag: string }; mirror?: { storage_path: string; storage_target_id: string | null; size: number; etag: string } | null }> {
  const seconds = teaserLength(probeSeconds(videoPath), sceneEnds);
  if (!(seconds > 0)) throw new Error("the video has no length");
  const assPath = join(dir, "teaser.ass");
  writeFileSync(assPath, teaserAss({ title, seconds, accent }));
  const teaserPath = join(dir, "teaser.mp4");
  ffmpegOrThrow(teaserArgs({ input: videoPath, assPath, fontsDir: existsSync(FONTS_DIR) ? FONTS_DIR : null, seconds, output: teaserPath }), "making the Instagram teaser");
  const teaserBytes = readFileSync(teaserPath);
  const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: teaserBytes });
  if (!put.ok) throw new Error(`teaser upload failed: HTTP ${put.status}`);
  const copy = mirror ? await uploadCopy(mirror, teaserBytes, "teaser") : null;
  return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: teaserBytes.length, seconds, fingerprint: { ...fingerprintOf(teaserBytes), etag: etagOf(put) }, mirror: copy };
}

// Cuts an already-made video into its Instagram Story parts (see story-cuts.ts)
// and uploads them, or makes a long video's Instagram teaser. Returns whether
// anything was made.
// A short-lived link to a stored file, for FFmpeg to read only the part it
// needs (the storage counts only the bytes actually read). Null when the
// storage cannot give one.
async function assetLink(id: string): Promise<string | null> {
  // A teaser reads about the first fifth of a long video.
  const res = await fetch(`${APP_URL}/api/render/asset/${id}?for=background&portion=0.2`, { headers: auth, redirect: "manual" });
  const location = res.headers.get("location");
  return res.status >= 300 && res.status < 400 && location && /^https:\/\//.test(location) ? location : null;
}

async function runStoryJob(job: StoryJob): Promise<boolean> {
  const dir = mkdtempSync(join(tmpdir(), "story-"));
  try {
    const video = join(dir, "video.mp4");
    if (job.teaser) {
      // The teaser is the video's first minute: FFmpeg reads just that much
      // through a link (videos are saved with their index first), instead of
      // the whole long video (hundreds of MB of the daily download allowance).
      const link = await assetLink(job.videoAssetId);
      if (!link) await fetchAsset(job.videoAssetId, video, "background");
      const made = await makeTeaser(link ?? video, job.boundaries, job.teaser.title, job.teaser.accent, job.teaser.output, dir);
      const res = await post("/api/render/story-complete", { contentId: job.contentId, teaser: made });
      if (!res.ok) throw new Error(`story-complete failed: HTTP ${res.status}`);
      return true;
    }
    await fetchAsset(job.videoAssetId, video, "background");
    const cuts = storyCuts(probeSeconds(video), job.boundaries);
    if (cuts.length < 2 || cuts.length > job.outputs.length) return false;
    const story: { storage_path: string; storage_target_id: string | null; size: number; seconds: number }[] = [];
    for (const [i, [a, b]] of cuts.entries()) {
      const partPath = join(dir, `story-${i + 1}.mp4`);
      ffmpegOrThrow(storyPartArgs(video, a, b, partPath), `cutting Story part ${i + 1}`);
      const target = job.outputs[i];
      const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(partPath) });
      if (!put.ok) throw new Error(`Story part upload failed: HTTP ${put.status}`);
      story.push({ storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(partPath).size, seconds: Math.round((b - a) * 10) / 10 });
    }
    const res = await post("/api/render/story-complete", { contentId: job.contentId, story });
    if (!res.ok) throw new Error(`story-complete failed: HTTP ${res.status}`);
    return true;
  } catch (error) {
    console.error(`story parts for ${job.contentId}: ${error instanceof Error ? error.message : "failed"}`);
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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
      const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(outPath) });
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

// ------------------------------------------------------------------ presenter looks
// Prepares one of the owner's looks: the clip sharpened to 1080x1920 and the
// face found in every frame (about 40 minutes), both uploaded for later videos.
async function runLookJob(job: PresenterLookJob): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "look-"));
  const report = async (body: Record<string, unknown>) => {
    const res = await post("/api/render/presenter-complete", { brandId: job.brandId, lookId: job.lookId, ...body });
    if (!res.ok) console.error(`presenter-complete failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
  try {
    if (!lipsyncReady()) throw new Error("the presenter is not set up in this run");
    const source = join(dir, "source");
    await downloadAsset(job.sourceAssetId, source);
    const hd = join(dir, "look.mp4");
    const data = join(dir, "look.npz");
    const started = Date.now();
    const result = runPresenter(["prepare", "--root", PRESENTER_ROOT, "--source", source, "--hd", hd, "--data", data, ...(job.blur ? ["--blur"] : [])], dir, "look");
    const upload = async (path: string, target: PresenterLookJob["hdOutput"]) => {
      const put = await putWithRetry(target.url, { method: target.method, headers: target.headers, body: readFileSync(path) });
      if (!put.ok) throw new Error(`upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
      return { storage_path: target.storage_path, storage_target_id: target.storage_target_id, size: statSync(path).size };
    };
    const hdStored = await upload(hd, job.hdOutput);
    const dataStored = await upload(data, job.dataOutput);
    await report({ ok: true, hd: hdStored, data: dataStored, frames: result.frames, seconds: result.seconds });
    console.log(`look ${job.lookId.slice(0, 8)} prepared (${result.frames ?? "?"} frames in ${Math.round((Date.now() - started) / 60_000)} min)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "the look could not be prepared";
    // A clip with no face, or too short, fails the same way every time.
    const retry = !/no face|too short|another version|do not match/i.test(message);
    console.error(`look ${job.lookId.slice(0, 8)} failed: ${message}`);
    await report({ ok: false, error: message, retry });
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
    for (let i = 0; i < MAX_JOBS && timeLeft(); i++) {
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

  for (let i = 0; i < MAX_JOBS && timeLeft(); i++) {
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
  // The owner's own footage, edited into shorts.
  let edited = 0;
  if (footageReady()) {
    for (let i = 0; i < 2 && timeLeft(); i++) {
      let result;
      try {
        result = await footageClaim();
      } catch (error) {
        console.error(error instanceof Error ? error.message : "footage-claim error");
        break;
      }
      if (result.empty || !result.footageJob) {
        if (result.error) {
          console.error(`footage-claim reported: ${result.error}`);
          continue;
        }
        break;
      }
      await runFootageJob(result.footageJob);
      edited++;
    }
  }
  // Slide images for carousel and image posts.
  let slideSets = 0;
  for (let i = 0; i < MAX_JOBS && timeLeft(); i++) {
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
  // Instagram Story parts for videos made before videos carried them (only
  // those going out within two days, a few per run).
  let storyCutsMade = 0;
  for (let i = 0; i < 3 && timeLeft(); i++) {
    let result: { storyJob?: StoryJob; empty?: boolean; error?: string };
    try {
      const res = await fetch(`${APP_URL}/api/render/story-claim`, { method: "POST", headers: auth });
      if (!res.ok) throw new Error(`story-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      result = (await res.json()) as { storyJob?: StoryJob; empty?: boolean; error?: string };
    } catch (error) {
      console.error(error instanceof Error ? error.message : "story-claim error");
      break;
    }
    if (result.empty || !result.storyJob) break;
    if (await runStoryJob(result.storyJob)) storyCutsMade++;
  }
  if (storyCutsMade > 0) console.log(`${storyCutsMade} video(s) cut into Instagram Story parts.`);
  // The owner's looks for the presenter, last: each takes about 40 minutes,
  // and posts that are due come first.
  let looks = 0;
  if (lipsyncReady()) {
    for (let i = 0; i < 2 && timeLeft(); i++) {
      let result: { lookJob?: PresenterLookJob; empty?: boolean; error?: string };
      try {
        const res = await fetch(`${APP_URL}/api/render/presenter-claim`, { method: "POST", headers: auth });
        if (!res.ok) throw new Error(`presenter-claim failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        result = (await res.json()) as { lookJob?: PresenterLookJob; empty?: boolean; error?: string };
      } catch (error) {
        console.error(error instanceof Error ? error.message : "presenter-claim error");
        break;
      }
      if (result.empty || !result.lookJob) {
        if (result.error) console.error(`presenter-claim reported: ${result.error}`);
        break;
      }
      await runLookJob(result.lookJob);
      looks++;
    }
  }
  if (looks > 0) console.log(`${looks} presenter look(s) prepared.`);
  console.log(`worker finished: ${voiced} voiced, ${rendered - videosWaitingForPictures} rendered, ${edited} footage edit(s), ${slideSets} slide set(s) drawn.${videosWaitingForPictures > 0 ? ` ${videosWaitingForPictures} video(s) waiting for the picture allowance to renew.` : ""}`);
  console.log(`storage reads: ${assetReads} file(s) downloaded, ${assetReuses} reused from this run's earlier downloads.`);
  rmSync(ASSET_CACHE_DIR, { recursive: true, force: true });
}

main().catch((error) => die(error instanceof Error ? error.message : String(error)));
