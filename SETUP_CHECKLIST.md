# Creator Engine — Setup Checklist

Status as of **24 November 2026**. The required setup is finished and was
checked on the live system. Part A is what is left for you. Part B is every
optional extra, with where to get it and where it goes. Part C is how to check
the system yourself.

Your app address: **https://creator-engine-beta.vercel.app**

A note on the outside services below (Azure, Google, Meta, Cloudflare,
Backblaze, Groq): the steps are correct in substance, but those companies
rename their menus often, so a button may be worded slightly differently from
what is written here.

---

## Where things stand

| Area | Status |
| --- | --- |
| App deployed, Vercel settings, worker password | Done |
| GitHub secrets (`APP_URL`, `CRON_SECRET`) | Done; the workers run successfully |
| Database migrations `0001`–`0028` | Done; confirmed by the System check |
| Database timer (every 10 minutes) | Done; seen calling the app |
| The app starts the video worker itself | Done; seen starting it for every job |
| Posting schedule (India time) | Done |
| Brand Kit | Done; all 14 parts complete (filled in and logo versions made on the live system) |
| Media descriptions | Done; the four Brand Kit files are labelled, and a model that can look at images is working |
| Voice | Done; the built-in voice records on the worker with no account |
| A real video and a real set of slides | Done; made on the live system by the start-to-end test |
| AI images (Cloudflare) | Done; used in the test video |
| AI writing | Works on one model; **add a second free provider** (Step 1 below) |
| YouTube | Keys in place; **connect the channel** (Step 3 below) |
| Facebook and Instagram, Azure voice, extra storage | Optional (Part B) |

---

## Part A — What is left for you

### Step 1 — Add one more free AI provider (5 min, important)

Only one of the 17 models switched on is answering reliably today: NVIDIA's
free service is slow, and OpenRouter's free models are often rate-limited. The
system keeps working on that one model, but it has no dependable spare. Two
free services are fast and need no card:

- [ ] **Groq:** https://console.groq.com → **API Keys** → **Create API Key** →
      copy it.
- [ ] **Google Gemini:** https://aistudio.google.com → **Get API key** →
      **Create API key** → copy it.
- [ ] In the app: **AI Gateway** → add the provider (**Groq** or **Google
      Gemini**) → paste the key → **Sync models**.
- [ ] **System check** → **Test an AI model now** to confirm one answers.

### Step 2 — Look at the two test posts (5 min)

The start-to-end test made two real posts that wait for your approval:

- [ ] **Posts** → *Give your AI agent one job* (a video with the new
      word-by-word captions and the male voice).
- [ ] **Posts** → *Five automations to set up this weekend* (a carousel of
      seven slide images).

Approve, edit or delete them. Nothing is published by the test.

### Step 3 — Connect your YouTube channel (2 min)

- [ ] **Channels** → **Connect YouTube** → sign in with the Google account
      that owns the channel. The keys are already in place.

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
- [ ] The app → **Channels** → **Connect YouTube**.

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
- [ ] The app → **Channels** → **Connect Facebook + Instagram**.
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

### B6 — Voices

Nothing to set up for a voice to work. Three free engines run on the worker,
each installed only when it is needed, and all three were checked on the live
worker:

| Engine | Used for | Account needed |
| --- | --- | --- |
| Built-in (Kokoro) | English and Hindi; the default | No |
| Second engine (Pocket TTS) | Nine more English voices; your own voice | No for its voices; yes for your own voice (below) |
| Safety net (Piper) | Records only if the built-in voice cannot | No |

- [ ] **Settings → Voice**: press Play on the samples, choose one voice for
      English and one for Hindi, **Save voice**. The default is the Indian male
      voice. To hear a new choice on an existing post, open the post and press
      **Regenerate voiceover**.

No free engine found has a voice trained on Indian English. The built-in
"Indian" voices are Hindi speakers reading English. The way to get your own
accent is your own voice:

### B7 — Your own voice (optional, about 10 minutes)

The second engine can copy a voice from a short recording. Its makers share
the model that does this only after their terms are accepted, which needs a
free Hugging Face account. Use only your own voice, or one you have clear
permission to use.

- [ ] Record 20 to 30 seconds of yourself speaking naturally in a quiet room
      (a phone voice recorder is fine). Upload the file in **Brand Brain →
      Media library**.
- [ ] Create a free account at https://huggingface.co. While signed in, open
      https://huggingface.co/kyutai/pocket-tts and press the button that
      accepts its terms.
- [ ] On Hugging Face: your picture → **Settings → Access Tokens → Create new
      token** → type **Read** → copy the token (it starts with `hf_`).
- [ ] On GitHub: the `creator-engine` repository → **Settings → Secrets and
      variables → Actions → New repository secret** → name `HF_TOKEN`, value
      the token → **Add secret**.
- [ ] In the app: **Settings → Voice** → choose **My own voice** → pick your
      recording → tick the box → **Save voice**.
- [ ] Check it: GitHub → **Actions → video-renderer → Run workflow** → tick
      *Install every voice engine and check that each one can record* → **Run**.
      Open the run; the step *Check the voice engines* ends with a line
      `CHECK copying a voice (needs HF_TOKEN): OK`.

Until all the steps are done, posts are recorded with the built-in voice, so
nothing stops working. This part could not be tested without your token.
Hindi posts keep their Hindi voice: the second engine speaks English only.

---

## Part C — Check the system yourself

Open **System check** in the app menu (above Settings). It looks at the live
system every time it opens and groups the result into six stages.

- [ ] **Check again** re-reads everything: database, timers, worker, models,
      voice, videos, slides, schedule and publishing. It only reads.
- [ ] **Test an AI model now** sends one small question to your models, best
      first, and reports which one answered and how fast.
- [ ] **Run the start-to-end test** makes one real video post and one real
      carousel from the ready-made library, through the same workers as any
      post. Nothing is published. It takes about five minutes; press
      **Check again** to watch the six steps turn green.

Each line is marked *Working*, *Needs attention*, *Not working* or *Optional,
not set up*, and anything that needs attention says what to do.

### Editing your own footage

- [ ] **Brand Brain → Media library** → upload a video you recorded → press
      **Make a short from this video** on it. A post is created and the worker
      edits the footage; a notification tells you when it is ready.

If you are speaking in it, the worker listens to the recording, drops talk
about the recording itself, false starts and sentences you said again, asks
the brand's writer which sentences make the strongest short (or chooses by
rule when no model answers), cuts and joins them in the order you said them,
and puts captions on your words. If there is no speech, it is cut into its
separate shots: the clips join the library, and a short montage with music is
made. Both were run on the live system with the two sample recordings the
start-to-end test uses.

Two limits to know. Supabase's free plan normally accepts files up to 50 MB,
which is about 20 to 30 seconds of phone video at full quality; for longer
footage connect a storage target under **Storage** (Part B5). And the test
recordings were small: a long, large file has not been tried yet.

If something looks stuck:

| What you see | Where to look |
| --- | --- |
| A post says "Making voiceover…" for more than 15 minutes | System check → Background work, then GitHub → Actions → **video-renderer** |
| A post says "Last attempt failed" | The reason is on the post; press **Regenerate voiceover** or **Redraw the images** |
| No new posts are being written | System check → AI models → **Test an AI model now** |
| A post did not go out at its time | The post's page shows the reason; reconnect the account in **Channels** if its sign-in expired |

---

## What runs automatically

| What | When |
| --- | --- |
| Collects research | Daily |
| Writes and reviews queued posts | At once when queued, and every 10 minutes |
| Voices each written post | Straight after it is written |
| Builds videos and slide images | At once when needed; the database timer also checks every 10 minutes |
| Publishes approved, scheduled posts | At the post's time in your audience's time zone, checked every 10 minutes |
| Tops up the evergreen bank | Mondays and Thursdays |
| Proposes next month's campaigns | The 1st of each month |

Your part: approve ideas and posts.

---

## Not yet proven on your live system

- Publishing to YouTube (the channel is not connected yet) and to Facebook
  and Instagram (not set up).
- A Hindi video on the live system (tested during development only).
- A complete AI-written post saved to the evergreen bank: the writing and
  review steps now run on the live system, but with one slow model answering
  a full cycle has not yet finished inside the hosting time limit. Step 1
  above is what makes this dependable.
