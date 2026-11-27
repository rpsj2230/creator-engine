/**
 * Renders the built-in background-music tracks into public/music/<key>.mp3.
 *
 * The tracks are composed in code (scripts/music/tracks.ts), so they are
 * original, reproducible and free of any licence. Every track is brought to the
 * same loudness, so the fixed mix level in the video renderer suits all of them.
 *
 * Usage:  npx tsx scripts/make-music.ts [key ...]     (no keys = all tracks)
 * Needs:  ffmpeg on the PATH.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MUSIC_TRACKS } from "../src/lib/media/music";
import { COMPOSITIONS } from "./music/tracks";
import { peak, scale, toWav } from "./music/synth";

const SAMPLE_RATE = 44100;
const TARGET_LUFS = -18; // integrated loudness of every finished track
const PEAK_CEILING = Math.pow(10, -2 / 20); // -2 dBFS, leaving room for the MP3 encoder
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "music");

function loudness(wavPath: string): number {
  const run = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", wavPath, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  const matches = [...(run.stderr ?? "").matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)];
  const last = matches[matches.length - 1];
  if (!last) throw new Error(`Could not measure loudness: ${(run.stderr ?? "").slice(-300)}`);
  return Number(last[1]);
}

function main(): void {
  const wanted = process.argv.slice(2);
  const tracks = MUSIC_TRACKS.filter((t) => wanted.length === 0 || wanted.includes(t.key));
  if (tracks.length === 0) throw new Error(`No such track. Known: ${MUSIC_TRACKS.map((t) => t.key).join(", ")}`);
  mkdirSync(OUT_DIR, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "music-"));
  try {
    for (const track of tracks) {
      const compose = COMPOSITIONS[track.key];
      if (!compose) throw new Error(`No composition for ${track.key}`);
      const buf = compose(SAMPLE_RATE);
      const seconds = buf.left.length / SAMPLE_RATE;
      if (Math.abs(seconds - track.seconds) > 0.01) throw new Error(`${track.key}: composed ${seconds}s but the catalogue says ${track.seconds}s`);

      // Measure at a safe level, then set the gain that reaches the target.
      scale(buf, 0.5 / peak(buf));
      const wav = join(dir, `${track.key}.wav`);
      writeFileSync(wav, toWav(buf));
      const measured = loudness(wav);
      let gain = Math.pow(10, (TARGET_LUFS - measured) / 20);
      if (0.5 * gain > PEAK_CEILING) gain = PEAK_CEILING / 0.5;
      scale(buf, gain);
      writeFileSync(wav, toWav(buf));

      const out = join(OUT_DIR, `${track.key}.mp3`);
      const enc = spawnSync(
        "ffmpeg",
        ["-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-map_metadata", "-1", "-metadata", `title=${track.title}`, "-c:a", "libmp3lame", "-b:a", "96k", "-ar", String(SAMPLE_RATE), out],
        { encoding: "utf8" },
      );
      if (enc.status !== 0) throw new Error(`ffmpeg failed for ${track.key}: ${enc.stderr}`);
      const finalLufs = loudness(out);
      console.log(
        `${track.key.padEnd(16)} ${seconds.toFixed(2).padStart(6)}s  ${finalLufs.toFixed(1)} LUFS  peak ${(20 * Math.log10(peak(buf))).toFixed(1)} dBFS  ${(statSync(out).size / 1024).toFixed(0)} KB`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
