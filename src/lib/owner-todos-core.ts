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
// "Mark as done": the owner says it is done (something the app cannot check
// at once); it then counts as done until "Show again".
export type TodoChoice = "skip" | "add" | "done";
export function todoChoices(rows: { details: { id?: unknown; skip?: unknown; add?: unknown; done?: unknown } | null }[]): Map<string, TodoChoice> {
  const seen = new Set<string>();
  const out = new Map<string, TodoChoice>();
  // Newest first: the first record of each item is its current choice.
  for (const r of rows) {
    const id = typeof r.details?.id === "string" ? r.details.id : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (r.details?.done === true) out.set(id, "done");
    else if (r.details?.skip === true) out.set(id, "skip");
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
export function markedDoneTodos(rows: { details: { id?: unknown; skip?: unknown; add?: unknown; done?: unknown } | null }[]): Set<string> {
  return new Set([...todoChoices(rows)].filter(([, c]) => c === "done").map(([id]) => id));
}
// `optional` marks an item that is optional by nature (so "Show again" puts it
// back as optional, and "Remove from my to-do" is offered once added).
export function applySkips(todos: OwnerTodo[], skipped: Set<string>, added: Set<string> = new Set(), markedDone: Set<string> = new Set()): OwnerTodo[] {
  return todos.map((t) => {
    if (t.state === "done") return t;
    if (markedDone.has(t.id)) return { ...t, state: "done" as const, markedDone: true, optional: t.state === "optional" };
    const optional = t.state === "optional";
    if (skipped.has(t.id)) return { ...t, state: "skipped" as const, optional };
    if (optional && added.has(t.id)) return { ...t, state: "todo" as const, optional: true };
    return optional ? { ...t, optional: true } : t;
  });
}
// `checkable`: the app can test it on demand ("Check now"), not only on its timer.
// `notes`: a question the owner may have about the steps, answered under them
// (a short text, an optional two-column table, then closing lines).
export type TodoNote = { title: string; intro?: string; table?: { head: [string, string]; rows: [string, string][] }; after?: string[] };
export type OwnerTodo = { id: string; title: string; why: string; steps: string[]; state: TodoState; detail?: string; priority: "high" | "normal"; optional?: boolean; checkable?: boolean; markedDone?: boolean; link?: { href: string; label: string }; notes?: TodoNote[] };

// The to-dos "Check now" can test at once.
export const CHECKABLE_TODOS = ["results-youtube-api", "results-youtube-reconnect", "results-instagram"] as const;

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
  // What YouTube and Instagram said when asked for results (results.ts), and
  // which Meta sign-in Instagram uses ("instagram": its own; else Facebook's).
  results?: { youtube?: string; instagram?: string };
  instagramLogin?: "instagram" | "meta";
  now?: Date;
};

const REPO = "rpsj2230/creator-engine";

export function ownerTodos(s: TodoSignals): OwnerTodo[] {
  const now = s.now ?? new Date();
  const backupFresh = Boolean(s.backup.at) && now.getTime() - new Date(s.backup.at as string).getTime() < 48 * 3_600_000;
  const todos: OwnerTodo[] = [
    {
      id: "pixabay",
      title: "A stock video key (Pixabay or Coverr)",
      why: "Footage scenes need real stock video clips. One key is enough. Pixabay: free (no card), also for commercial use, no credit needed, and one key gives both videos and photos. Coverr: free Demo tier (50 searches an hour) with many vertical clips; the app adds a credit line to the caption of a post that uses one. Without a key, scenes fall back to AI pictures (limited each day) or free photo archives, which are often off-topic.",
      steps: [
        "Sign up free at pixabay.com (Join), then open pixabay.com/api/docs while signed in: your key is shown in the “Parameters” section next to “key”.",
        "Vercel → your project (creator-engine) → Settings → Environment Variables → Add: Key PIXABAY_API_KEY, Value = the key, Environment: Production. Save.",
        "Tell Claude (or redeploy from Vercel → Deployments → Redeploy). The next video made uses it, and this item ticks itself off.",
        "Or Coverr instead: see the next item.",
      ],
      state: s.stockVideoKey ? "done" : "todo",
      detail: s.stockVideoKey === null ? "Not known yet: no video has been made since this check was added." : undefined,
      priority: "high",
    },
    {
      id: "coverr",
      title: "A second stock video source: Coverr (optional)",
      why: "More clips to choose from, many of them vertical. Free Demo tier: 50 searches an hour, no card. The app never takes Coverr's premium clips (on the free tier they come watermarked) or AI-made ones, tells Coverr when a clip is used (their rule), and adds one credit line (“Stock footage: … on Coverr”) only to posts that use a Coverr clip.",
      steps: [
        "Sign in at coverr.co → Profile → API → Create application. The key is shown at once.",
        "Vercel → your project (creator-engine) → Settings → Environment Variables → Add: Key COVERR_API_KEY, Value = the key, Environment: Production. Save.",
        "Tell Claude (or redeploy from Vercel → Deployments → Redeploy). Videos made after that search Coverr as well as Pixabay.",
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
      notes: [
        {
          title: "If you reset the Supabase database password, what else needs updating?",
          intro: "Nothing that runs today. Checked across the whole project:",
          table: {
            head: ["Where", "Uses the database password?"],
            rows: [
              ["The app on Vercel", "No. It connects with Supabase's API keys (SUPABASE_SECRET_KEY, the publishable key), which a password reset does not change."],
              ["Video, publish and background workers (GitHub Actions)", "No. They use CRON_SECRET and the app's address."],
              ["The database's 10-minute timer", "No. It uses the app's address and its own worker password."],
              ["SUPABASE_DB_URL (GitHub secret, for the backup)", "Yes: create it (or update it) with the new password."],
              ["RESTORE_DB_URL (GitHub secret, for restoring)", "Yes, if you ever added it. Update it to the new password, or add it only when you need a restore."],
              ["A database tool on your own computer (e.g. TablePlus, DBeaver)", "Yes, if you saved a connection in one."],
            ],
          },
          after: [
            "Your clients' databases are separate Supabase projects with their own passwords, so a reset here does not affect them.",
            "So: reset the password, put the Session pooler URI into SUPABASE_DB_URL, let your password manager generate and save BACKUP_PASSPHRASE, then run database-backup.",
            "This item ticks itself off once the first backup exists. If the run fails, open GitHub → Actions → database-backup and read the failed run's message (most often a wrong password in SUPABASE_DB_URL), or ask Claude to read it.",
          ],
        },
      ],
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
  // Learning from results: what the owner must allow once for the app to
  // read how long viewers watch.
  if (s.results?.youtube === "api-off") {
    todos.push({
      id: "results-youtube-api",
      title: "Let the app read your YouTube watch time (2 minutes, free)",
      why: "To learn which hooks and topics hold viewers longest, the app reads each video's average watch time from YouTube Analytics. Google keeps that switched off until you turn it on for the project your YouTube sign-in uses. Until then only views, likes and comments are read.",
      steps: [
        "console.cloud.google.com → choose the project of your Google sign-in (the one with this app's OAuth client).",
        "APIs & Services → Library → search “YouTube Analytics API” → Enable.",
        "Press Check now: the app asks YouTube Analytics at once and this item ticks itself off. (Without it, the next results check does the same, within a day.) Just enabled? Google can take a few minutes to apply it.",
      ],
      state: "todo",
      priority: "normal",
      checkable: true,
    });
  } else if (s.results?.youtube === "reconnect") {
    todos.push({
      id: "results-youtube-reconnect",
      title: "Connect YouTube again, to read watch time",
      why: "Reading how long viewers watch needs one more permission (“View YouTube Analytics reports”) than publishing. Until then only views, likes and comments are read.",
      steps: ["Open the link below, sign in with the channel's Google account and allow everything asked. Publishing carries on as before.", "Then press Check now: this item ticks itself off once watch time can be read."],
      state: "todo",
      priority: "normal",
      checkable: true,
      link: { href: "/api/social/youtube/connect", label: "Connect YouTube again" },
    });
  }
  if (s.results?.instagram === "permission") {
    const own = s.instagramLogin === "instagram";
    todos.push({
      id: "results-instagram",
      title: "Let the app read your Instagram results",
      why: "To learn which hooks and topics hold viewers longest, the app reads each Reel's average watch time, shares and saves. Instagram needs one more permission for that, which must first be added to your Meta app.",
      steps: [
        `developers.facebook.com → My Apps → your app → Use cases → ${own ? "“API setup with Instagram login”" : "the Instagram use case (manage messaging and content on Instagram)"} → Customize → Permissions → add ${own ? "instagram_business_manage_insights" : "instagram_manage_insights"} (“Ready for testing” is enough for your own account).`,
        "Then open the link below and allow the new permission. Publishing carries on as before.",
        "Then press Check now: the app asks Instagram for your newest post's results and this item ticks itself off when it answers. (No Instagram post published yet? Mark it as done; the first results check after a post goes out confirms it.)",
      ],
      state: "todo",
      priority: "normal",
      checkable: true,
      link: { href: `/api/social/${own ? "instagram" : "meta"}/connect?insights=1`, label: own ? "Connect Instagram again with results" : "Connect Facebook and Instagram again with results" },
    });
  }
  if (s.aiPicturesUsedUp) {
    todos.push({
      id: "ai-pictures",
      title: "Free AI pictures ran out today (optional)",
      why: "The free Cloudflare plan allows about 40 to 100 AI pictures a day. Explainer boards and stock footage now cover most scenes, so this matters less with a stock video key in.",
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
  { title: "Other whiteboard looks (optional)", detail: "The built-in whiteboard already draws handwriting, boxes, arrows, flowcharts and tables. handanim could add a different hand-drawn look; nothing for you to do, and a side-by-side sample can be made on request.", status: "next" },
  { title: "A visual plan for every scene", detail: "Board or real footage chosen from each scene's words; your own media used once each, never repeated.", status: "done" },
  { title: "Real stock video footage", detail: "Footage scenes use Pixabay clips (your key is set), with Coverr as an optional second source (see your to-do).", status: "done" },
  { title: "Teaching structure for AI posts", detail: "Hook → why it matters → everyday analogy → steps with one worked example → common mistake → one-line recap.", status: "done" },
  { title: "Hook tournament", detail: "Five hooks written with different proven formulas; an independent judge picks the strongest for each post.", status: "done" },
  { title: "Tighter 40–55 second scripts", detail: "Shorter scripts hold attention better, and fit an Instagram Story as a video.", status: "done" },
  { title: "Stock video library", detail: "Clips used in videos you schedule or publish are remembered (as a list, not copies of the files), labelled with the library's own tags, the search that found them and the sentence they showed, and used first when they suit a scene. Clips from rejected or re-made videos never join, none shows in two posts in a row, unused ones drop off after six months, and you can block any (Brand Brain → Media → Stock clips).", status: "done" },
  { title: "Hindi videos", detail: "2 a week (Settings → Hindi videos): Hindi versions of the best approved English videos, in Devanagari, with the Hindi voice, captions, cover and boards.", status: "done" },
  { title: "Faster editing", detail: "Footage and pictures cut into shots of about three seconds, a punch-in zoom as the voice says each key word (numbers, amounts, the topic's words), a soft whoosh and a quick push at each scene change. Boards and slides are never cut or zoomed.", status: "done" },
  { title: "Learning from results", detail: "Watch time, views, shares and saves of each published video are read from YouTube and Instagram twice a day; the openings, topics, series and lengths that hold viewers longest go to every planner and writer (the app's AI and the ChatGPT prompts). Shown on the Dashboard; needs one-time permissions (see your to-do when asked).", status: "done" },
  { title: "Series formats", detail: "“AI in 60 Seconds” and “NRI Money Myths”, one episode a week each: numbered titles, the same opening and sign-off every time, the series label on the cover and its hashtag in the caption, planned by the app's AI and the ChatGPT prompts.", status: "done" },
];
