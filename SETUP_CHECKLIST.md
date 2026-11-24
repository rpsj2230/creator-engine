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
| Vercel: `CRON_SECRET` | **Replace** | It exists, but it was created for you and its value cannot be read back. Step 1 replaces it with one you know. |
| Database migrations `0001`–`0015`, `0017`, `0018`, `0020`, `0021`, `0022` | Done | Confirmed: their tables and columns exist. |
| Database migrations `0016`, `0019` | Check | They only change data, so they cannot be confirmed from outside. Both are safe to run again (Step 2). |
| Database migration `0023` | **To do** | New: built-in background music (Step 2). |
| GitHub Actions: 4 background workers | **Failing** | All four are switched on, but every run fails because the two repository secrets are empty (Step 1). Until this is fixed nothing happens automatically: no writing queue, no videos, no publishing, no evergreen top-up. |
| In-app setup (language, AI keys, Constitution, Brand Kit) | Check | Cannot be seen from outside; Steps 3 to 6. |
| Azure voice, AI images, auto-publishing | Optional | Not set up. The app works without them (Part C). |

---

## Part A — Required, in this order

### Step 1 — Connect the background workers (10 min) — most important

The workers run on GitHub and call your app. They need to know the app's
address and share one password with it.

**1a. Create the password**

- [ ] Make one long random value: 40 or more characters, **letters and numbers
      only**. Any password generator works. Keep it open in a note for the next
      few minutes; you will paste it in two places.

**1b. Put it in Vercel**

- [ ] Vercel → project **creator-engine** → **Settings → Environment Variables**.
- [ ] Find `CRON_SECRET` → **⋯ → Edit** → replace the value with your new one →
      **Save** (environment: Production).
- [ ] **Deployments** → the top deployment → **⋯ → Redeploy** → wait until it
      shows *Ready*. The new value only takes effect after this.

**1c. Put it in GitHub**

- [ ] GitHub → repository **rpsj2230/creator-engine** → **Settings → Secrets and
      variables → Actions** → **Secrets** tab → **New repository secret**, twice:

| Name | Value |
| --- | --- |
| `APP_URL` | `https://creator-engine-beta.vercel.app` |
| `CRON_SECRET` | the same value you saved in Vercel |

**1d. Confirm it works**

- [ ] GitHub → **Actions** → **content-worker** → **Run workflow** → it should
      turn green within a minute.
- [ ] Do the same for **video-renderer** (takes 1–2 minutes; it installs FFmpeg
      first) and **publisher**.

If a run is red, open it and read the last lines: `401` means the two
`CRON_SECRET` values differ or Vercel was not redeployed; `URL rejected` means
`APP_URL` is empty or mistyped.

### Step 2 — Database migrations (5 min)

Where: Supabase → your project → **SQL Editor** → **New query** → paste the whole
file → **Run**. The files are in the repository under `supabase/migrations/`.

- [ ] `0023_brand_kit_music_preset.sql` — **new**; switches on the built-in
      background music.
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
- [ ] **Background music** (needs migration `0023`): press play on the six
      built-in tracks, then choose **A suitable track for each post**, one fixed
      track, or **None**. Nothing needs to be uploaded. The setting is *None*
      until you change it.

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
- [ ] **Make a post without AI.** Evergreen bank → open any English short video →
      **Use this post now**. It opens in Content, *Awaiting approval*, labelled
      *Evergreen post · no AI*. Within a minute it should have a voiceover.
- [ ] **Make the video.** GitHub → Actions → **video-renderer** → **Run
      workflow**. After 3 to 5 minutes the post page shows the video. Check: the
      voice plays to the very last word, captions are readable, your watermark is
      in the corner, and the music (if chosen) sits quietly under the voice.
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
