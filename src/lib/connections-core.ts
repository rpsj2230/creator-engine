// The Connections page: every account, key and background job the app uses,
// with whether it works, what it is for, and what to do. Pure helpers here.

export type ConnState = "ok" | "needs" | "warn" | "off" | "optional";
export type ConnGroup = "channels" | "storage" | "ai" | "media" | "auto" | "setup";
export type ConnRow = { key: string; group: ConnGroup; name: string; purpose: string; state: ConnState; detail: string; fix?: string; href?: string };

export const GROUPS: { id: ConnGroup; title: string; about: string }[] = [
  { id: "channels", title: "Channels you publish to", about: "The accounts posts go out to." },
  { id: "storage", title: "File storage", about: "Where videos, voiceovers, pictures and slides are kept." },
  { id: "ai", title: "AI providers", about: "The services whose models research, write and check posts. One working is enough; more give spares." },
  { id: "media", title: "Pictures, voice and alerts", about: "Stock clips and photos, AI pictures, the voice, and alerts on your devices." },
  { id: "auto", title: "Runs by itself", about: "Timers and workers that do the work while the app is closed (Supabase, Vercel and GitHub Actions)." },
  { id: "setup", title: "Set once", about: "The foundations everything else stands on." },
];

export const STATE_TEXT: Record<ConnState, string> = { ok: "Working", needs: "Needs you", warn: "Check", off: "Not set up", optional: "Optional" };

// A System check row's state as a connection state.
export function fromCheck(state: "ok" | "attention" | "problem" | "off", optional = false): ConnState {
  if (state === "ok") return "ok";
  if (state === "problem") return "needs";
  if (state === "attention") return "warn";
  return optional ? "optional" : "off";
}

// Which saved AI provider a well-known service is, by its address.
export function presetHost(baseUrl: string): string {
  try {
    const host = new URL(baseUrl.replace(/YOUR[-_A-Z]*/g, "x")).hostname;
    if (host.endsWith("trycloudflare.com") || host === "localhost" || host.endsWith(".ngrok-free.app")) return "your-computer";
    return host.split(".").slice(-2).join(".");
  } catch {
    return "";
  }
}

export type SavedProvider = { name: string; base_url: string; enabled: boolean; has_key: boolean; last_status: string | null; last_error: string | null };
export type Preset = { id: string; name: string; base_url: string };

// One row per well-known AI service (and per other saved provider): working,
// switched off, without a key, or not added.
export function aiRows(presets: Preset[], saved: SavedProvider[]): ConnRow[] {
  const used = new Set<number>();
  const rows: ConnRow[] = [];
  const seen = new Set<string>();
  for (const p of presets) {
    if (p.id === "custom") continue;
    const host = presetHost(p.base_url);
    const key = host === "your-computer" ? "your-computer" : p.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = host === "your-computer" ? "Your computer (Ollama / LM Studio)" : p.name;
    const index = saved.findIndex((s, i) => !used.has(i) && host !== "" && presetHost(s.base_url) === host);
    if (index === -1) {
      rows.push({ key: `ai:${key}`, group: "ai", name, purpose: "AI models", state: "optional", detail: "Not added.", href: "/ai" });
      continue;
    }
    used.add(index);
    rows.push(savedRow(key, name, saved[index]));
  }
  saved.forEach((s, i) => {
    if (!used.has(i)) rows.push(savedRow(`other:${i}`, s.name, s));
  });
  return rows;
}

function savedRow(key: string, name: string, s: SavedProvider): ConnRow {
  const base = { key: `ai:${key}`, group: "ai" as const, name, purpose: "AI models", href: "/ai" };
  if (!s.enabled) return { ...base, state: "off", detail: "Added, but switched off." };
  if (!s.has_key) return { ...base, state: "needs", detail: "Switched on, but its key is missing.", fix: "AI Gateway → this provider → add the key." };
  if (s.last_status === "error" && s.last_error) return { ...base, state: "warn", detail: `Switched on. The last call failed: ${s.last_error.slice(0, 160)}` };
  return { ...base, state: "ok", detail: "Switched on, with a key." };
}

const ORDER: Record<ConnState, number> = { needs: 0, warn: 1, ok: 2, off: 3, optional: 4 };
export function sortRows(rows: ConnRow[]): ConnRow[] {
  return [...rows].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}

export function summary(rows: ConnRow[]): Record<ConnState, number> {
  const out: Record<ConnState, number> = { ok: 0, needs: 0, warn: 0, off: 0, optional: 0 };
  for (const r of rows) out[r.state] += 1;
  return out;
}
