// The owner's to-do list: things only the owner can set up (a key, a
// password, a paid plan), each checked by the app itself and ticked off when
// done, with the exact steps. And the quality roadmap: what has been built to
// raise quality and what comes next, so the plan is always visible. Pure.

export const WORKER_CAPABILITIES_ACTION = "worker.capabilities";

export type TodoState = "todo" | "done" | "optional" | "skipped";

// The owner's choice on a to-do, latest wins per item: "Skip" hides a to-do
// (or an optional item) from Needs me and the count; the To-do page keeps it,
// marked Skipped, with "Show again". "Add to my to-do" turns an optional item
// into a to-do, shown in Needs me until it is done or skipped.
export const TODO_SKIP_ACTION = "owner_todo.skip";
export type TodoChoice = "skip" | "add";
export function todoChoices(rows: { details: { id?: unknown; skip?: unknown; add?: unknown } | null }[]): Map<string, TodoChoice> {
  const seen = new Set<string>();
  const out = new Map<string, TodoChoice>();
  // Newest first: the first record of each item is its current choice.
  for (const r of rows) {
    const id = typeof r.details?.id === "string" ? r.details.id : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (r.details?.skip === true) out.set(id, "skip");
    else if (r.details?.add === true) out.set(id, "add");
  }
  return out;
}
export function skippedTodos(rows: { details: { id?: unknown; skip?: unknown; add?: unknown } | null }[]): Set<string> {
  return new Set([...todoChoices(rows)].filter(([, c]) => c === "skip").map(([id]) => id));
}
export function addedTodos(rows: { details: { id?: unknown; skip?: unknown; add?: unknown } | null }[]): Set<string> {
  return new Set([...todoChoices(rows)].filter(([, c]) => c === "add").map(([id]) => id));
}
// `optional` marks an item that is optional by nature (so "Show again" puts it
// back as optional, and "Remove from my to-do" is offered once added).
export function applySkips(todos: OwnerTodo[], skipped: Set<string>, added: Set<string> = new Set()): OwnerTodo[] {
  return todos.map((t) => {
    if (t.state === "done") return t;
    const optional = t.state === "optional";
    if (skipped.has(t.id)) return { ...t, state: "skipped" as const, optional };
    if (optional && added.has(t.id)) return { ...t, state: "todo" as const, optional: true };
    return optional ? { ...t, optional: true } : t;
  });
}
export type OwnerTodo = { id: string; title: string; why: string; steps: string[]; state: TodoState; detail?: string; priority: "high" | "normal"; optional?: boolean };

export type TodoSignals = {
  // A stock-video key on the worker (GitHub secret) or the app (Vercel).
  stockVideoKey: boolean | null;
  coverrKey?: boolean;
  // Free AI pictures: set up, and whether today's allowance ran out recently.
  aiPictures: boolean | null;
  aiPicturesUsedUp: boolean;
  backup: { at: string | null; known: boolean };
  // A natural online voice (Azure) instead of the built-in voice.
  onlineVoice: boolean;
  // Videos waiting because the file storage's daily download cap was reached.
  storageCapWaiting?: number;
  // Whether the database accepts long videos yet (false: migration 0033 to run).
  longVideosReady?: boolean;
  now?: Date;
};

const REPO = "rpsj2230/creator-engine";

export function ownerTodos(s: TodoSignals): OwnerTodo[] {
  const now = s.now ?? new Date();
  const backupFresh = Boolean(s.backup.at) && now.getTime() - new Date(s.backup.at as string).getTime() < 48 * 3_600_000;
  const todos: OwnerTodo[] = [
    {
      id: "pixabay",
      title: "Add a free Pixabay key (real stock video and better photos)",
      why: "Footage scenes need real stock video clips. Pexels has paused new keys, so Pixabay is the source: free, also for commercial use, no credit needed, and one key gives both videos and photos. Without a key, scenes fall back to AI pictures (limited each day) or free photo archives, which are often off-topic.",
      steps: [
        "Sign up free at pixabay.com (Join), then open pixabay.com/api/docs while signed in: your key is shown in the “Parameters” section next to “key”.",
        "Vercel → your project (creator-engine) → Settings → Environment Variables → Add: Key PIXABAY_API_KEY, Value = the key, Environment: Production. Save.",
        "Tell Claude (or redeploy from Vercel → Deployments → Redeploy). The next video made uses it, and this item ticks itself off.",
      ],
      state: s.stockVideoKey ? "done" : "todo",
      detail: s.stockVideoKey === null ? "Not known yet: no video has been made since this check was added." : undefined,
      priority: "high",
    },
    {
      id: "coverr",
      title: "A second stock video source: Coverr (optional)",
      why: "A backup library with many vertical clips. Its free tier asks for a credit, which the app adds to the caption (“Stock footage: Coverr”) only on posts that use a Coverr clip.",
      steps: [
        "Sign up at coverr.co, then open coverr.co/developers (or Profile → API) and add an app to get an API key.",
        "Vercel → your project → Settings → Environment Variables → Add: COVERR_API_KEY = the key (Production). Redeploy.",
      ],
      state: s.coverrKey ? "done" : "optional",
      priority: "normal",
    },
    {
      id: "backup",
      title: "Turn on the nightly database backup",
      why: "Your posts, answers and Personal knowledge live in one database. A nightly encrypted copy protects them from mistakes and outages.",
      steps: [
        "Supabase → Project Settings → Database → Reset database password → Generate a password (letters and numbers only) → save it in your password manager. Nothing else in the app uses this password.",
        "Supabase → Connect → Session pooler → copy the URI and put the new password in place of [YOUR-PASSWORD].",
        `GitHub ${REPO} → Settings → Secrets and variables → Actions → New repository secret: SUPABASE_DB_URL = that URI.`,
        "Add another secret: BACKUP_PASSPHRASE = 20 or more random characters (let your password manager generate it). You never need to type it again: to restore, GitHub → Actions → database-restore decrypts with this secret, behind your GitHub sign-in. Keep a copy anyway, in case the secret is ever deleted.",
        "GitHub → Actions → database-backup → Run workflow. This item ticks itself off once a backup exists.",
      ],
      state: backupFresh ? "done" : "todo",
      detail: s.backup.known ? (s.backup.at ? `Last backup: ${s.backup.at.slice(0, 10)}.` : "No backup has been made yet.") : "GitHub could not be asked just now.",
      priority: "high",
    },
    {
      id: "voice",
      title: "A more natural voice (optional, free tier)",
      why: "Videos use the built-in voice. Microsoft Azure's neural voices sound more natural, and its free tier (0.5 million characters a month) covers about 300 videos.",
      steps: [
        "Sign in at portal.azure.com → Create a resource → Speech → pricing tier Free F0 → Create.",
        "Open it → Keys and Endpoint → copy Key 1 and the Location/Region (for example southeastasia).",
        "Vercel → your project → Settings → Environment Variables: AZURE_SPEECH_KEY = the key, AZURE_SPEECH_REGION = the region. Redeploy. New voiceovers use it; the built-in voice stays as the fallback.",
      ],
      state: s.onlineVoice ? "done" : "optional",
      priority: "normal",
    },
  ];
  if (s.longVideosReady === false) {
    todos.unshift({
      id: "long-videos",
      title: "Switch on long YouTube videos (one copy-paste in Supabase)",
      why: "Long videos are a new kind of post, and the database must be told about it once. Until then, no long video is planned.",
      steps: [
        "Open supabase.com → your project → SQL Editor → New query.",
        "Paste this and press Run: alter table public.content_items drop constraint if exists content_items_format_check; alter table public.content_items add constraint content_items_format_check check (format in ('short_video', 'long_video', 'carousel', 'image', 'text'));",
        "This item ticks itself off within half an hour, and the first long video is planned on the next pass.",
      ],
      state: "todo",
      priority: "high",
    });
  }
  if ((s.storageCapWaiting ?? 0) > 0) {
    todos.unshift({
      id: "storage-cap",
      title: "Raise the daily download cap of your Backblaze B2 storage",
      why: `Your files (videos, voiceovers, covers) are kept in Backblaze B2, whose daily download cap was reached, so ${s.storageCapWaiting} video${s.storageCapWaiting === 1 ? " is" : "s are"} waiting. They are built by themselves when the cap renews (midnight UTC, 8 am in Singapore), but every video build and every preview you watch counts towards it.`,
      steps: [
        "Sign in at backblaze.com → My Account → Caps & Alerts.",
        "Set the daily caps for Download Bandwidth and Class B Transactions to about US$0.50 each (downloads cost about US$0.01 per GB, so this is plenty and costs cents in practice).",
        "Save. Waiting videos are then built within the hour.",
      ],
      state: "todo",
      priority: "high",
    });
  }
  if (s.aiPicturesUsedUp) {
    todos.push({
      id: "ai-pictures",
      title: "Free AI pictures ran out today (optional)",
      why: "The free Cloudflare plan allows about 40 to 100 AI pictures a day. Explainer boards and stock footage now cover most scenes, so this matters less once the Pexels key is in.",
      steps: ["Nothing is needed: the allowance renews daily.", "For more pictures: Cloudflare dashboard → Workers & Pages → Plans → Workers Paid (US$5 a month)."],
      state: "optional",
      priority: "normal",
    });
  }
  return todos;
}

// How many to-dos need the owner now (shown in the menu count).
export const openTodos = (todos: OwnerTodo[]): number => todos.filter((t) => t.state === "todo").length;

// ------------------------------------------------------------ quality roadmap
export type RoadmapItem = { title: string; detail: string; status: "done" | "building" | "next" | "needs-you" };

export const QUALITY_ROADMAP: RoadmapItem[] = [
  { title: "Bold thumbnail covers", detail: "Big fitted lines, the key word boxed in the brand colour, background blurred so nothing shows through.", status: "done" },
  { title: "Teacher-style explainer boards", detail: "Numbers, terms, steps, flows and comparisons drawn on screen, revealed as the voice explains them.", status: "done" },
  { title: "Whiteboard explainers", detail: "Handwritten in your colours on a white board, a pen writing each word (Settings → Video style per topic); dark boards as the fallback.", status: "done" },
  { title: "More whiteboard engines (whiteboard-video-studio, handanim)", detail: "As further fallbacks, once package installs are allowed for this project and you have seen their samples.", status: "needs-you" },
  { title: "A visual plan for every scene", detail: "Board or real footage chosen from each scene's words; your own media used once each, never repeated.", status: "done" },
  { title: "Real stock video footage", detail: "Built: footage scenes use Pixabay clips (Coverr and existing Pexels keys as extra sources). Needs your free Pixabay key (see your to-do).", status: "needs-you" },
  { title: "Teaching structure for AI posts", detail: "Hook → why it matters → everyday analogy → steps with one worked example → common mistake → one-line recap.", status: "done" },
  { title: "Hook tournament", detail: "Five hooks written with different proven formulas; an independent judge picks the strongest for each post.", status: "done" },
  { title: "Tighter 40–55 second scripts", detail: "Shorter scripts hold attention better, and fit an Instagram Story as a video.", status: "done" },
  { title: "Stock video library", detail: "Clips found for your topics saved to the Media library, tagged and reused, so the best footage builds up over time.", status: "next" },
  { title: "Hindi videos", detail: "2 a week (Settings → Hindi videos): Hindi versions of the best approved English videos, in Devanagari, with the Hindi voice, captions, cover and boards.", status: "done" },
  { title: "Faster editing", detail: "Shorter cuts, punch-in zooms on key words and soft transition sounds, like the best explainer channels.", status: "next" },
  { title: "Learning from results", detail: "Hooks and topics that hold viewers longest (from YouTube and Instagram insights) shape the next posts.", status: "next" },
  { title: "Series formats", detail: "Recurring formats such as “AI in 60 seconds” and “NRI money myths”, so viewers come back for the next one.", status: "next" },
];
