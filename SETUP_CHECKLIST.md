# Creator Engine — Setup Checklist

Status checked on **24 November 2026** against the live system (database, Vercel
and GitHub). Work through **Part A in order**; it takes about 45 minutes and is
everything needed for the app to run on its own. Part B proves it works end to
end. Part C is optional and can wait.

Your app address: **https://creator-engine-beta.vercel.app**

---

## Where things stand

| Area | Status | Notes |
| --- | --- | --- |
| App deployed on Vercel | Done | Live at the address above, on the latest code. |
| Vercel: `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Done | Present in Production. |
| Vercel: `CRON_SECRET` | Done | Replaced on 24 November 2026 with a new value, which was given to you in the chat. The same value goes into GitHub in Step 1. |
| Database migrations `0001`–`0015`, `0017`, `0018`, `0020`–`0023` | Done | Confirmed: their tables and columns exist. |
| Database migrations `0016`, `0019` | Check | They only change data, so they cannot be confirmed from outside. Both are safe to run again (Step 2). |
| Database migration `0024` | Done | Confirmed applied. |
| Database migration `0025` | **To do** | New: slide images for carousel and image posts (Step 2). |
| GitHub Actions: 4 background workers | Done | Secrets added and verified on 24 November 2026: the content worker and the video renderer both ran successfully against the live app. |
| GitHub's timer | **Slow** | GitHub has been starting the scheduled workers only every 4 to 12 hours on this repository, not every 15 to 20 minutes. Until that is solved, press **Run workflow** when you want something now (see "When things run"). |
| In-app setup (language, AI keys, Constitution, Brand Kit) | Check | Cannot be seen from outside; Steps 3 to 6. |
| Azure voice, AI images, auto-publishing | Optional | Not set up. The app works without them (Part C). |

---

## Part A — Required, in this order

### Step 1 — Connect the background workers (5 min) — most important

The workers run on GitHub and call your app. They need the app's address and
the password the app already has. The password is saved in Vercel; only the
GitHub side is left. (GitHub does not allow it to be set for you from outside.)

- [ ] GitHub → repository **rpsj2230/creator-engine** → **Settings → Secrets and
      variables → Actions** → **Secrets** tab → **New repository secret**, twice:

| Name | Value |
| --- | --- |
| `APP_URL` | `https://creator-engine-beta.vercel.app` |
| `CRON_SECRET` | the 64-character value given to you in the chat on 24 November 2026 |

Paste each value with no spaces before or after it.

**Confirm it works**

- [ ] GitHub → **Actions** → **content-worker** → **Run workflow** → it should
      turn green within a minute.
- [ ] Do the same for **video-renderer** (takes 1–2 minutes; it installs FFmpeg
      first) and **publisher**.

If a run is red, open it and read the last lines: `401` means the `CRON_SECRET`
value does not match the one in Vercel; `URL rejected` means `APP_URL` is empty
or mistyped.

To change the password later: choose a new value (40 or more letters and
numbers), save it in Vercel → Settings → Environment Variables → `CRON_SECRET`,
**redeploy**, then update the GitHub secret to match.

### Step 2 — Database migrations (5 min)

Where: Supabase → your project → **SQL Editor** → **New query** → paste the whole
file → **Run**. The files are in the repository under `supabase/migrations/`.

- [ ] `0025_slide_images.sql` — **new**; carousel and image posts get branded
      slide images. It also queues the carousel and image posts you already have.
- [ ] `0016_strong_agents.sql` — run again if unsure; it is safe to repeat.
- [ ] `0019_seed_agent_routes.sql` — run again if unsure; safe to repeat. It
      fills each agent's model list from the models you have enabled, so it is
      worth running once more **after Step 4**.

### Step 3 — App settings (3 min)

Where: the app → **Settings**.

- [ ] **Primary language: English.** Saving this also sets the default voice to
      the warm English voice. Keep **Hindi** ticked under languages so Hindi
      posts stay available.
- [ ] **Time zone:** `Asia/Singapore`.
- [ ] **App URL:** `https://creator-engine-beta.vercel.app` (used for links and
      for the sign-in redirects of the publishing connectors).

### Step 4 — AI provider keys (10 min)

Where: the app → **AI Gateway**. Free keys: OpenRouter (openrouter.ai), NVIDIA
NIM (build.nvidia.com), Groq (console.groq.com).

- [ ] For each provider: open it → paste the API key → **Save**. Keys are stored
      encrypted.
- [ ] On each provider: **Sync models**, then **enable** the strong models.
- [ ] Run migration `0019` once more (Step 2) so every agent gets its model list,
      or adjust it by hand in **AI Gateway → Agent team**.

More than one provider is what gives you fallback: when one is rate-limited, the
next is used.

### Step 5 — Approve the Brand Constitution and pillars (5 min)

Agents refuse to write until these are approved.

- [ ] **Brand Brain → Constitution** → review → **Approve**.
- [ ] **Brand Brain → Content pillars** → review the two pillars (AI & automation,
      NRI / Singapore life) and their shares → approve.

### Step 6 — Brand Kit (10 min)

- [ ] **Brand Brain → Media library** → upload your **logo** and a **transparent
      watermark** (PNG).
- [ ] **Brand Brain → Brand Kit** → choose them as *Display logo* and
      *Watermark* → **Save Brand Kit**. Colours and fonts already default to your
      brand (navy, cyan, white).
- [ ] **Background music**: press play on the six built-in tracks, then choose
      **A suitable track for each post**, one fixed track, or **None**. Nothing
      needs to be uploaded. The setting is *None* until you change it. With *A
      suitable track for each post* you choose once and every video then gets a
      track picked from its own topic and words; each post's page shows the
      track chosen and lets you change it for that post.
- [ ] (When you have photos or clips) **Media library**: upload them with a few
      **tags** each, such as `singapore`, `laptop`, `family`. Posts made without
      AI use the ones whose tags match their words as the video's visuals.

### Step 7 — Storage (nothing to do to start)

With no storage connected, voiceovers and videos are kept in the built-in
Supabase bucket (about 1 GB free), which is enough to begin. To add room later,
see Part C.

---

## Part B — First run: prove it works (15 min)

These steps also exercise the parts that could not be tested outside your live
system (see the list at the end).

- [ ] **Read what the system already knows.** *Brand Brain → Writing playbook*
      shows the hook formulas, structures, example posts and quality rules.
      *Brand Brain → Evergreen bank* lists all 38 ready-made posts.
- [ ] **Change something** (needs migration `0024`): on the Writing playbook,
      edit a hook formula or add one of your own; in the Evergreen bank, open a
      post → **Edit**. Every item can be switched off, and a built-in one can be
      restored at any time.
- [ ] **Make a post without AI.** Evergreen bank → open any English short video →
      **Use this post now**. It opens in Content, *Awaiting approval*, labelled
      *Evergreen post · no AI*. Within a minute it should have a voiceover.
- [ ] **Make the video.** GitHub → Actions → **video-renderer** → **Run
      workflow**. After 3 to 5 minutes the post page shows the video. Check: the
      voice plays to the very last word, captions are readable, your watermark is
      in the corner, and the music (if chosen) sits quietly under the voice.
- [ ] **Make a carousel** (needs migration `0025`). Evergreen bank → filter by
      *Carousel* → **Use this post now**, then run **video-renderer** again. The
      post page shows one branded image per slide, with your watermark in the
      corner and, if it has a transparent background, large and faint behind
      the text.
- [ ] **Approve it**, set a date, then open **Schedule** and try **Download
      kit**. This is the zero-cost publishing path: video, caption and hashtags
      in one file.
- [ ] **Make a post with AI.** Evergreen bank → **Write one more now** (takes a
      few minutes). A new post in the bank proves the AI keys, the writer, the
      reviewers and the quality checks all work.
- [ ] **Plan a month.** Content → plan the month → approve an idea, and watch it
      move through *In AI review* to *Awaiting approval* on its own.

If something does not appear: check the bell (notifications) in the app, then
the latest run under GitHub → Actions. A post that failed to render shows the
reason on its own page.

---

## Part C — Optional, any time

### Better voice: Azure Speech (15 min)

Voice already works at no cost. Azure's free tier (F0) is higher quality and is
free every month with no 12-month limit; a card is needed to open the account.

- [ ] portal.azure.com → create a **Speech** resource → pricing tier **Free F0** →
      region **Southeast Asia** or **Central India**.
- [ ] Copy **Key 1** and the region's short name (for example `southeastasia`).
- [ ] Vercel → Environment Variables → add `AZURE_SPEECH_KEY` and
      `AZURE_SPEECH_REGION` → **Redeploy**.

### Offline backup voice: Kokoro (5 min)

Only used if both Azure and the free online voice fail.

- [ ] GitHub → Settings → Secrets and variables → Actions → **Variables** tab →
      `ENABLE_KOKORO` = `true`. (Alternative: `ENABLE_PIPER` = `true`.)

### AI images for scenes without your media (10 min)

Without this, such scenes are shown as branded caption cards.

- [ ] dash.cloudflare.com → copy your **Account ID**; create an **API token** with
      the **Workers AI** permission.
- [ ] GitHub → repository **Secrets**: `CF_ACCOUNT_ID` and `CF_API_TOKEN`.

### More storage (10 min)

- [ ] Cloudflare R2 or Backblaze B2 (10 GB free each): create a bucket and an
      access key, then add it in the app → **Storage → Add target**.

### Auto-publishing (30–60 min, plus review time)

You can skip this and publish by hand with **Schedule → Download kit**.

**YouTube** — uploads stay private until Google has audited the project.

- [ ] Google Cloud Console → enable **YouTube Data API v3** → create an OAuth
      client (Web application) with the redirect address
      `https://creator-engine-beta.vercel.app/api/social/youtube/callback`.
- [ ] Vercel → add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` → **Redeploy**.
- [ ] App → **Publishing** → **Connect YouTube**.

**Facebook and Instagram** — needs a Meta app and App Review.

- [ ] developers.facebook.com → create an app → add **Facebook Login** with the
      redirect address
      `https://creator-engine-beta.vercel.app/api/social/meta/callback`.
- [ ] Vercel → add `META_APP_ID` and `META_APP_SECRET` → **Redeploy**.
- [ ] Your Instagram must be a **Business or Creator** account linked to a
      Facebook **Page**.
- [ ] Submit the app for **App Review** (`pages_manage_posts`,
      `instagram_content_publish`).
- [ ] App → **Publishing** → **Connect Facebook + Instagram**.

Limits set by the platforms, not by this app: Facebook can post to **Pages**
only, not personal profiles; **X (Twitter)** is not offered because posting
needs a paid plan; WhatsApp is reached by cross-posting from Facebook or
Instagram.

### Let Claude manage the database directly (2 min)

- [ ] Reconnect the **Supabase** connector in Claude. Migrations can then be
      applied for you instead of being sent as files.

---

## What runs automatically once Part A is done

| What | When (Singapore time) |
| --- | --- |
| Collects research from your feeds | Daily, 08:30 |
| Writes and reviews the posts that are due | Daily, 10:00, plus every 15 minutes for the queue |
| Proposes next month's campaigns | The 1st of each month, 11:00 |
| Voices each written post | Straight after it is written |
| Builds the videos | Three times an hour |
| Publishes approved, scheduled posts (if connected) | Twice an hour |
| Tops up the evergreen bank | Mondays and Thursdays, 13:17 |

Your part: approve ideas, approve posts, and (without auto-publishing) post the
downloaded kit.

---

## When things run

GitHub's timer is meant to start the workers every 15 to 20 minutes, but on this
repository it has been starting them only every 4 to 12 hours. Nothing is lost:
work simply waits for the next run. When you want a video or slide images now:

- GitHub → **Actions** → **video-renderer** → **Run workflow** (videos and slide
  images), or **content-worker** → **Run workflow** (writing and reviewing).

Each run takes one to three minutes.

## Not built yet

- **Auto-publishing of slide images.** Videos can be auto-published once the
  connectors are set up; carousels and image posts are published by hand from
  the kit download, which contains the slide images in order.

## Not yet proven on your live system

Everything is covered by automated tests and real FFmpeg renders, but these
depend on outside services that could not be reached from the build
environment. Part B checks the first three.

- The free online voice running on Vercel.
- The full write → voice → video chain against your database and storage.
- The built-in music by ear: it is measured (loudness, clean looping, level
  under the voice) but has not been listened to. Preview it before switching it
  on.
- Kokoro / Piper offline voice, Cloudflare image generation, and the YouTube
  and Meta connectors — each needs your own account to test.
