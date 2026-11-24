// The built-in background-music library: original instrumental beds composed in
// code (scripts/make-music.ts) and shipped with the app in public/music, so a
// brand has music to choose from without uploading or licensing anything.
//
// A bed is mixed quietly under the narration of every video. The Brand Kit
// stores one preset: "none", "auto" (a suitable track is chosen per post), or
// the key of one track. An uploaded track in the kit takes priority over these.

export type MusicCategory = "ai" | "nri" | "general";

export type MusicTrack = {
  key: string;
  title: string;
  // One line the owner reads when choosing.
  description: string;
  seconds: number;
  // Topics the track suits, used by the automatic choice.
  suits: MusicCategory[];
};

export const MUSIC_TRACKS: MusicTrack[] = [
  { key: "calm-focus", title: "Calm Focus", description: "Soft pads with light bell notes. Suits explainers and how-to posts.", seconds: 64, suits: ["ai", "nri", "general"] },
  { key: "soft-pulse", title: "Soft Pulse", description: "A light beat with a marimba pattern. Suits tech and productivity posts.", seconds: 57.6, suits: ["ai", "general"] },
  { key: "bright-morning", title: "Bright Morning", description: "An upbeat plucked pattern that builds gently. Suits tips and good news.", seconds: 60, suits: ["ai", "nri", "general"] },
  { key: "deep-think", title: "Deep Think", description: "Slow, darker pads. Suits serious or thoughtful topics.", seconds: 64, suits: ["ai", "general"] },
  { key: "warm-evening", title: "Warm Evening", description: "Gentle electric-piano chords. Suits stories and reflections.", seconds: 53.333, suits: ["nri", "general"] },
  { key: "homeward", title: "Homeward", description: "A drone with a slow flute-like melody. Suits home, family and NRI-life posts.", seconds: 64, suits: ["nri"] },
];

export const MUSIC_NONE = "none";
export const MUSIC_AUTO = "auto";

const KEYS = new Set(MUSIC_TRACKS.map((t) => t.key));

export function isMusicPreset(value: unknown): value is string {
  return typeof value === "string" && (value === MUSIC_NONE || value === MUSIC_AUTO || KEYS.has(value));
}

// The public URL path of a built-in track (served from public/music).
export function musicUrl(key: string): string {
  return `/music/${key}.mp3`;
}

// A small, stable hash so the same post always gets the same track.
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Which built-in track a post gets: null for no music, the chosen track, or —
// on "auto" — one that suits the post's topic, rotated by the post's id so
// consecutive posts vary but a re-render keeps its track.
export function pickMusic(preset: string | null | undefined, seed: string, category: MusicCategory = "general"): string | null {
  if (!preset || preset === MUSIC_NONE) return null;
  if (KEYS.has(preset)) return preset;
  if (preset !== MUSIC_AUTO) return null;
  const pool = MUSIC_TRACKS.filter((t) => t.suits.includes(category));
  const from = pool.length > 0 ? pool : MUSIC_TRACKS;
  return from[hash(seed) % from.length].key;
}
