import { createHmac, timingSafeEqual } from "node:crypto";

// Graphics cards for the presenter's lip-sync (pure, tested): the order in
// which the free providers are tried, their limits, and the short-lived key
// a provider's worker uses instead of the app's secret.
//
// The presenter workflow (.github/workflows/presenter.yml) tries the
// providers in this order, each only when its keys are set as repository
// secrets, it is within its free allowance and it has not just failed:
//
//   Modal (about US$30 of free use a month), Google Colab (a few hours a day
//   on the free tier), Kaggle (about 30 hours a week),
//
// Colab comes before Kaggle because it starts at once: measured on 10
// December, Colab gave a card and finished the set-up in about 4 minutes,
// while Kaggle kept each run in its queue for about 30 minutes first.
//
// then GitHub's own runners (OpenVINO or PyTorch on the CPU), which take over
// whatever the graphics cards did not make. A provider's worker takes parts
// with a lease (GPU_LEASE_MINUTES); a part whose lease ran out, or whose run
// stopped, is offered again, to the next provider or to GitHub.

export const GPU_PROVIDERS = ["modal", "colab", "kaggle"] as const;
export type GpuProvider = (typeof GPU_PROVIDERS)[number];
export const isGpuProvider = (v: unknown): v is GpuProvider => typeof v === "string" && (GPU_PROVIDERS as readonly string[]).includes(v);
export const GPU_PROVIDER_NAMES: Record<GpuProvider, string> = { modal: "Modal", kaggle: "Kaggle", colab: "Google Colab" };

// How much of each provider's free allowance the app uses, well within it:
// Modal's US$30 a month buys about 45 hours of a T4 with its CPU and memory;
// Kaggle gives about 30 GPU hours a week; Colab's free tier a few hours a day.
export const GPU_LIMITS: Record<GpuProvider, { windowDays: number; hours: number; per: string }> = {
  modal: { windowDays: 30, hours: 25, per: "30 days" },
  kaggle: { windowDays: 7, hours: 25, per: "7 days" },
  colab: { windowDays: 1, hours: 3, per: "day" },
};
// A provider whose run failed rests this long before it is tried again.
export const GPU_REST_HOURS = 6;
// A new run that has not taken its first part after this long did not start.
// Measured on 10 December: Colab about 4 minutes (the card at once, set-up
// 2.8); Kaggle about 33 (about 30 in its queue, set-up 2.3).
export const GPU_START_MINUTES: Record<GpuProvider, number> = { modal: 30, colab: 30, kaggle: 60 };
// A run that has not been heard from (a part taken or reported) for this long
// has stopped; its parts are offered again.
export const GPU_SILENT_MINUTES = 20;
// A part taken by a graphics card is offered again after this long; one takes
// a few minutes there.
export const GPU_LEASE_MINUTES = 30;
// A run's worker takes no new part after this long.
export const GPU_RUN_MINUTES = 240;

// Measured on 10 December on a T4 (Kaggle and Colab): about 0.2 seconds a
// frame, the model and the mouth's sharpening together, and about half a
// minute a part to load the models and fetch the look and the voice.
export const GPU_SECONDS_A_FRAME = 0.2;
export const GPU_SECONDS_A_PART = 30;
// When the work waiting would keep one card busy for longer than this, two
// providers are started side by side (the first two in the order: Colab and
// Kaggle while Modal is unused), each taking the next part waiting. For less,
// one card does it all: Kaggle's queue holds a run for about 30 minutes, so
// it would arrive with little left to do.
export const GPU_SIDE_BY_SIDE_MINUTES = 60;
export const GPU_SIDE_BY_SIDE = 2;

// Minutes of one card's time for `work` circle frames in `parts` parts.
export function gpuCardMinutes(work: number, parts: number): number {
  return (Math.max(0, work) * GPU_SECONDS_A_FRAME + Math.max(0, parts) * GPU_SECONDS_A_PART) / 60;
}

// How many providers to run at once for that much work.
export const gpuSlots = (cardMinutes: number): number => (cardMinutes > GPU_SIDE_BY_SIDE_MINUTES ? GPU_SIDE_BY_SIDE : 1);

export type GpuRunStatus = "starting" | "working" | "finished" | "failed";
export type GpuRun = {
  id: string;
  provider: GpuProvider;
  status: GpuRunStatus;
  started_at: string;
  seen_at: string | null;
  ended_at: string | null;
  parts?: number;
  error?: string | null;
};

const HOUR = 3_600_000;
const MINUTE = 60_000;

// The time a run used: to its end, or to now while it runs (at most 12 hours,
// the longest any of the providers allows).
export function runHours(run: GpuRun, now: Date = new Date()): number {
  const start = Date.parse(run.started_at);
  if (!Number.isFinite(start)) return 0;
  const endText = run.ended_at ?? (run.status === "finished" || run.status === "failed" ? run.seen_at ?? run.started_at : null);
  const end = endText ? Date.parse(endText) : now.getTime();
  return Math.min(12, Math.max(0, (end - start) / HOUR));
}

const startMinutes = (run: GpuRun): number => GPU_START_MINUTES[run.provider] ?? 30;

// A run still going: started recently and not yet heard from, or heard from
// recently.
export function runActive(run: GpuRun, now: Date = new Date()): boolean {
  if (run.status === "finished" || run.status === "failed" || run.ended_at) return false;
  const t = now.getTime();
  if (run.seen_at) return t - Date.parse(run.seen_at) < GPU_SILENT_MINUTES * MINUTE;
  return t - Date.parse(run.started_at) < startMinutes(run) * MINUTE;
}

// Why a run that is still marked as going is over: it never took a part, or
// it went silent. Null while it is active (or already ended).
export function runOverReason(run: GpuRun, now: Date = new Date()): string | null {
  if (run.status === "finished" || run.status === "failed" || run.ended_at || runActive(run, now)) return null;
  return run.seen_at
    ? `nothing heard from it for ${GPU_SILENT_MINUTES} minutes`
    : `it did not take a part within ${startMinutes(run)} minutes`;
}

export type GpuPlan = {
  // The providers to try now, in order.
  order: GpuProvider[];
  // A run already going (from an earlier workflow run), if any.
  active: GpuRun | null;
  // Every run still going (two when they ran side by side).
  running: GpuRun[];
  // Providers left out, and why (for the workflow's log).
  skipped: { provider: GpuProvider; reason: string }[];
};

// Which providers to try, from those whose keys are set (`have`) and the
// runs of the last 30 days.
export function gpuOrder(have: readonly string[], runs: readonly GpuRun[], now: Date = new Date()): GpuPlan {
  const t = now.getTime();
  const running = runs.filter((r) => runActive(r, now));
  const active = running[0] ?? null;
  const order: GpuProvider[] = [];
  const skipped: GpuPlan["skipped"] = [];
  for (const provider of GPU_PROVIDERS) {
    if (!have.includes(provider)) {
      skipped.push({ provider, reason: "its keys are not set" });
      continue;
    }
    const limit = GPU_LIMITS[provider];
    const mine = runs.filter((r) => r.provider === provider);
    const used = mine.filter((r) => t - Date.parse(r.started_at) < limit.windowDays * 24 * HOUR).reduce((sum, r) => sum + runHours(r, now), 0);
    if (used >= limit.hours) {
      skipped.push({ provider, reason: `${used.toFixed(1)} of ${limit.hours} hours used in the last ${limit.per}` });
      continue;
    }
    const failed = mine
      .filter((r) => r.status === "failed")
      .map((r) => Date.parse(r.ended_at ?? r.seen_at ?? r.started_at))
      .filter((at) => Number.isFinite(at))
      .sort((a, b) => b - a)[0];
    if (failed !== undefined && t - failed < GPU_REST_HOURS * HOUR) {
      skipped.push({ provider, reason: `it failed ${Math.round((t - failed) / MINUTE)} minutes ago and rests for ${GPU_REST_HOURS} hours` });
      continue;
    }
    order.push(provider);
  }
  return { order, active, running, skipped };
}

// A lip-sync part that may be taken: waiting, or taken and abandoned (its
// lease ran out; without a lease, taken longer ago than `stuckMinutes`), and
// with tries left.
export type LeasedPart = { status: string; tries: number; claimed_at: string | null; lease_until?: string | null };
export function partAbandoned(p: LeasedPart, now: Date, stuckMinutes: number): boolean {
  if (p.status !== "working") return false;
  if (p.lease_until) return Date.parse(p.lease_until) <= now.getTime();
  return !p.claimed_at || Date.parse(p.claimed_at) < now.getTime() - stuckMinutes * MINUTE;
}
export const partOpen = (p: LeasedPart, now: Date, stuckMinutes: number, maxTries: number): boolean =>
  p.tries < maxTries && (p.status === "waiting" || partAbandoned(p, now, stuckMinutes));

// ---------------------------------------------------------------------------
// The worker key. A provider's worker never receives the app's secret: the
// workflow asks the app for a key that names the provider and the run, ends
// after a few hours, and is accepted only for taking and reporting lip-sync
// parts and for downloading the files of the parts that run has taken.
//
//   pw1.<provider>.<run id>.<expiry, seconds>.<HMAC-SHA256, base64url>

export const WORKER_KEY_HOURS = 6;
export const WORKER_KEY_MAX_HOURS = 12;
const KEY_VERSION = "pw1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(`presenter-worker|${payload}`).digest("base64url");

export function mintWorkerKey(secret: string, provider: GpuProvider, runId: string, now: Date = new Date(), hours: number = WORKER_KEY_HOURS): string {
  if (!secret) throw new Error("The app's secret is not set.");
  if (!isGpuProvider(provider) || !UUID.test(runId)) throw new Error("Not a provider's run.");
  const life = Math.min(WORKER_KEY_MAX_HOURS, Math.max(0.1, hours));
  const expires = Math.floor(now.getTime() / 1000 + life * 3600);
  const payload = `${KEY_VERSION}.${provider}.${runId.toLowerCase()}.${expires}`;
  return `${payload}.${sign(secret, payload)}`;
}

export type WorkerKey = { provider: GpuProvider; runId: string; expiresAt: Date };

export function readWorkerKey(secret: string | undefined, token: string | null | undefined, now: Date = new Date()): WorkerKey | null {
  if (!secret || typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== KEY_VERSION) return null;
  const [, provider, runId, expText, signature] = parts;
  if (!isGpuProvider(provider) || !UUID.test(runId) || !/^\d{9,11}$/.test(expText)) return null;
  const expected = Buffer.from(sign(secret, parts.slice(0, 4).join(".")));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const expiresMs = Number(expText) * 1000;
  // Expired, or claiming a longer life than any key is given.
  if (expiresMs <= now.getTime() || expiresMs > now.getTime() + WORKER_KEY_MAX_HOURS * HOUR + MINUTE) return null;
  return { provider, runId, expiresAt: new Date(expiresMs) };
}

// The key from an "Authorization: Bearer …" header.
export const bearerToken = (header: string | null | undefined): string | null => {
  const m = /^Bearer\s+(\S+)$/.exec(header ?? "");
  return m ? m[1] : null;
};
