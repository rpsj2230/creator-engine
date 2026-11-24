# Creator Engine — Setup Checklist

Status as of **24 November 2026**. Part A is what is left to do now (about 20
minutes). Part B is every optional extra, with where to get it and where it
goes. Part C is a first-run check.

Your app address: **https://creator-engine-beta.vercel.app**

A note on the outside services below (Azure, Google, Meta, Cloudflare,
Backblaze): the steps are correct in substance, but those companies rename
their menus often, so a button may be worded slightly differently from what is
written here.

---

## Where things stand

| Area | Status |
| --- | --- |
| App deployed, Vercel settings, worker password | Done |
| GitHub secrets (`APP_URL`, `CRON_SECRET`) | Done; verified, the workers run successfully |
| Database migrations `0001`–`0025` | Done |
| App settings, AI keys, Constitution and pillars, Brand Kit logo and watermark, music | Done (you confirmed) |
| Database migrations `0026`, `0027`, `0028`, database timer, GitHub token, posting schedule | Done (you confirmed) |
| Video worker on GitHub | Done; verified: about 40 seconds a run, FFmpeg installed from its cache |
| Brand Kit identity | **To do**: one button (Step 5) |
| Describe your media | **To do again** (Step 6): the first attempt met a model that was not available; every model is now tried in turn |
| Azure voice, AI images, auto-publishing, extra storage | Optional (Part B) |

---

## Part A — To do now

### Step 1 — Three migrations (5 min)

Supabase → **SQL Editor** → **New query** → paste the whole file → **Run**. The
files are in the repository under `supabase/migrations/`.

- [ ] `0026_database_timer.sql` — a dependable timer inside the database.
- [ ] `0027_posting_schedule.sql` — posting days and times for your audience.
- [ ] `0028_brand_identity.sql` — the wider Brand Kit.

### Step 2 — Switch the database timer on (2 min)

GitHub's own timer has been starting the workers only every 4 to 12 hours. The
database timer from `0026` calls the app every ten minutes instead, but it
needs your app address and worker password, stored encrypted.

- [ ] In the Supabase SQL Editor, run the one-line statement from the file
      **`set-timer-secrets.sql`** that was sent to you in the chat (it is not in
      the repository, because it contains the password). It replies
      *"Saved. The timer starts calling the app within ten minutes."*

If you ever change the worker password, run that statement again with the new one.

### Step 3 — Let the app start the video worker itself (5 min)

With this, a video or a set of slide images is started the moment it is needed,
and arrives in a few minutes.

- [ ] GitHub → your profile picture → **Settings** → **Developer settings** →
      **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
- [ ] **Token name:** `creator-engine worker`. **Expiration:** the longest offered.
- [ ] **Repository access:** *Only select repositories* → `creator-engine`.
- [ ] **Permissions** → **Repository permissions** → **Actions: Read and write**.
      Leave everything else as it is.
- [ ] **Generate token** and copy it (it starts with `github_pat_`).
- [ ] Vercel → project **creator-engine** → **Settings → Environment Variables** →
      add `GITHUB_DISPATCH_TOKEN` with that value (Production; mark it
      *Sensitive*) → **Save** → **Deployments** → top deployment → **⋯ → Redeploy**.
- [ ] Check: the app → **Settings** → *Background work* shows **Starts by itself**.

When the token expires, GitHub emails you; make a new one and update the variable.

### Step 4 — Posting schedule (2 min)

- [ ] The app → **Settings → Posting schedule**: confirm the audience time zone
      (India), the days to post on, and the times. The starting times suit an
      India audience (evening first, then lunch, then the morning commute; a
      later start at weekends). **Save**.

### Step 5 — Complete the Brand Kit (1 min)

- [ ] **Brand Brain → Brand Kit** → **Fill in the rest for me**. It writes your
      mission, audience, tone, words to avoid, hashtags, sign-off, imagery
      style, secondary colour and copyright line from your brand's own name,
      handle, pillars and colours, and makes the logo versions from your own
      logo. It shows each step as it goes. Nothing you wrote is changed, and
      you can edit anything afterwards (then press **Save Brand Kit**).

If your logo is on a solid background rather than a transparent one, the logo
versions cannot be made from it and the page says so; everything else is still
filled in.

### Step 6 — Describe the media you already uploaded (2 min)

New uploads are described and tagged automatically. For what is already there:

- [ ] **Brand Brain → Media library** → **Describe and tag them all**.

This needs one AI model that can look at images. In **AI Gateway**, make sure at
least one enabled model has "vision" in its name, or is a Gemini, Llama 3.2
Vision, Llama 4, Qwen-VL or Pixtral model (OpenRouter, Groq and NVIDIA all
offer free ones). Without one, tags are taken from the file name instead.

---

## Part B — Optional extras: where to get them, where they go

None of these is uploaded inside the app. Each is a key that goes into
**Vercel** or **GitHub**, after which the app shows a **Connect** button or
simply starts using it.

### B1 — Azure voice (better voice quality)

*Free: the "F0" tier is free every month with no end date. A card is required
to open the account, and is not charged on F0. If you prefer not to give a
card, skip this: the free voice already works.*

- [ ] https://portal.azure.com → sign up → **Create a resource** → search
      **Speech** → **Create**.
- [ ] **Region:** *Central India* or *Southeast Asia*. **Pricing tier:** **Free F0**.
      Create it and open the resource.
- [ ] **Keys and Endpoint** → copy **KEY 1** and the **Location/Region** (for
      example `centralindia`).
- [ ] **Where it goes:** Vercel → Settings → Environment Variables → add
      `AZURE_SPEECH_KEY` (the key) and `AZURE_SPEECH_REGION` (the region) →
      **Redeploy**.

### B2 — AI images for scenes that have no photo or clip of yours

*Free: Cloudflare Workers AI has a free daily allowance and needs no card.*

- [ ] https://dash.cloudflare.com → sign up → copy your **Account ID** (shown on
      the right of the account home page, and in the address bar).
- [ ] **My Profile → API Tokens → Create Token** → template **Workers AI** →
      **Continue** → **Create Token** → copy it.
- [ ] **Where it goes:** GitHub → repository → **Settings → Secrets and variables
      → Actions → Secrets** → add `CF_ACCOUNT_ID` and `CF_API_TOKEN`.

### B3 — Auto-publishing to YouTube

*Free. Until Google has reviewed your project, videos uploaded this way are
set to private on YouTube; you make them public by hand, or apply for the
review.*

- [ ] https://console.cloud.google.com → create a project → **APIs & Services →
      Library** → enable **YouTube Data API v3**.
- [ ] **APIs & Services → OAuth consent screen** → *External* → fill in the app
      name and your email → add yourself under **Test users**.
- [ ] **Credentials → Create credentials → OAuth client ID** → *Web
      application* → **Authorised redirect URI:**
      `https://creator-engine-beta.vercel.app/api/social/youtube/callback` → Create.
- [ ] **Where it goes:** Vercel → add `GOOGLE_CLIENT_ID` and
      `GOOGLE_CLIENT_SECRET` → **Redeploy**.
- [ ] The app → **Publishing** → **Connect YouTube**.

### B4 — Auto-publishing to Facebook and Instagram

*Free. Your Instagram must be a Business or Creator account linked to a
Facebook Page. Facebook can post to Pages only, not personal profiles.*

- [ ] https://developers.facebook.com → **My Apps → Create App** → type
      *Business*.
- [ ] Add the product **Facebook Login** → **Settings** → **Valid OAuth Redirect
      URIs:** `https://creator-engine-beta.vercel.app/api/social/meta/callback`.
- [ ] **App settings → Basic** → copy the **App ID** and **App secret**.
- [ ] **Where it goes:** Vercel → add `META_APP_ID` and `META_APP_SECRET` →
      **Redeploy**.
- [ ] The app → **Publishing** → **Connect Facebook + Instagram**.
- [ ] For posts to be visible to everyone, switch the Meta app to **Live**. If
      Meta then asks for it, request the permissions `pages_manage_posts` and
      `instagram_content_publish` under **App Review**.

What is published: a short video goes out as a video or Reel; a carousel or
image post goes out as its slide images (Instagram takes up to 10 per carousel).
X (Twitter) is not offered, because posting there needs a paid plan.

### B5 — More storage

*Nothing is needed to start: files go to the built-in storage (about 1 GB).
Both options below give 10 GB free.*

**Cloudflare R2**

- [ ] https://dash.cloudflare.com → **R2** → **Create bucket** (for example
      `creator-media`).
- [ ] Open the bucket → **Settings → CORS policy** → allow your app address for
      `GET` and `PUT` (uploads go straight from your browser to the bucket).
- [ ] **R2 → Manage API tokens → Create API token** → *Object Read & Write* for
      that bucket → copy the **Access Key ID**, the **Secret Access Key** and
      the **endpoint** (`https://<account-id>.r2.cloudflarestorage.com`).

**Backblaze B2**

- [ ] https://www.backblaze.com → **B2 Cloud Storage** → **Create a bucket**
      (private).
- [ ] **Application Keys → Add a New Application Key** for that bucket (read and
      write) → copy the **keyID** and **applicationKey**. The bucket page shows
      the **endpoint** (for example `https://s3.us-west-004.backblazeb2.com`)
      and the region (`us-west-004`).
- [ ] Add a CORS rule for your app address on the bucket.

**Where it goes (either one):** the app → **Storage** → *Add target* → name,
provider, endpoint, bucket, region (`auto` for R2), capacity `10`, access key
ID, secret access key → Save. New files then go to the target with most room.

### B6 — Offline backup voice

Only used if both Azure and the free online voice fail.

- [ ] GitHub → repository → **Settings → Secrets and variables → Actions →
      Variables** → `ENABLE_KOKORO` = `true`.

---

## Part C — First run: prove it works (15 min)

- [ ] **A video without AI.** Brand Brain → Evergreen bank → open an English
      short video → **Use this post now**. Within a few minutes the post page
      shows a voiceover and then the video. Check the voice plays to the last
      word, the captions read well, and your watermark is in the corner.
- [ ] **A carousel.** Evergreen bank → filter by *Carousel* → **Use this post
      now**. The post page shows one branded image per slide, with your
      watermark in the corner and, if its background is transparent, large and
      faint in the centre.
- [ ] **A Hindi video.** Do the same with a Hindi post and check the Hindi
      captions show as letters, not empty boxes.
- [ ] **Music.** Brand Brain → Brand Kit → press **Play** on a track. If one
      does not play, the reason is written beside it; please send it to me.
- [ ] **A post with AI.** Evergreen bank → **Write one more now**.
- [ ] **Approve one**, set a date, and open **Schedule → Download kit**.

If something does not appear, check the bell in the app, then GitHub → Actions.
A post that failed shows the reason on its own page. You can always start the
worker by hand: GitHub → Actions → **video-renderer** → **Run workflow**.

---

## What runs automatically

| What | When |
| --- | --- |
| Collects research | Daily |
| Writes and reviews queued posts | At once when queued, and every 10 minutes |
| Voices each written post | Straight after it is written |
| Builds videos and slide images | At once when needed (with Step 3), else on the timer |
| Publishes approved, scheduled posts | At the post's time in your audience's time zone, checked every 10 minutes |
| Tops up the evergreen bank | Mondays and Thursdays |
| Proposes next month's campaigns | The 1st of each month |

Your part: approve ideas and posts.

---

## Not yet proven on your live system

Everything is covered by automated tests and by real renders made during
development, but these could only be confirmed on your own accounts:

- A complete video and a complete set of slides produced on GitHub's worker
  with your Brand Kit (the first run in Part C).
- The database timer and the automatic start (Steps 2 and 3).
- Describing media with one of your enabled AI models.
- The built-in music by ear.
- Azure, Cloudflare images, YouTube and Meta, each of which needs your account.
