# Creator Engine — Setup Checklist

Status as of **24 November 2026**. The required setup is finished and was
checked on the live system. Part A is what is left for you. Part B is every
optional extra, with where to get it and where it goes. Part C is how to check
the system yourself.

Your app address: **https://social.rupash.indevs.in**

A note on the outside services below (Azure, Google, Meta, Cloudflare,
Backblaze, Groq): the steps are correct in substance, but those companies
rename their menus often, so a button may be worded slightly differently from
what is written here.


## The app's two addresses

- **Main:** https://social.rupash.indevs.in, for you and your audience.
- **Backup:** https://creator-engine-beta.vercel.app, which always works. The
  workers and the database timer use it, so they keep running even if the
  main domain is down. If the main address ever fails to open, use this one.

Wherever a step below asks for a **return address** (Google, Meta, LinkedIn,
Supabase), add it for **both** addresses, so signing in works on either.
**Settings → This app's web address** lists every such value for both
addresses, each with a Copy button, and shows whether each address answers.
Never set one address to redirect to the other.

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
| Voice | Done; the built-in voice records on the worker with no account. A Hindi and Hinglish voice was added (B6) |
| Editing your own footage | Done; cuts your talk down, or watches a silent video and narrates it (Part C) |
| A real video and a real set of slides | Done; made on the live system by the start-to-end test |
| AI images (Cloudflare) | Done; used in the test video. When the free daily allowance runs out, videos now wait for it instead of being built plain (B2) |
| A Hindi video | Done; a silent sample was narrated in Hindi on the live system, with the feminine wording for your female voice |
| AI writing | Works on one model; **add a second free provider** (Step 1 below) |
| YouTube | Keys in place, and you are a test user: **connect the channel** (Step 3 below). In Testing the sign-in is renewed weekly; the app reminds you |
| Public home page, privacy policy, terms | Done; needed only if you take the Google project out of Testing (B3) |
| Facebook and Instagram (no business needed, B4), LinkedIn (B8), Azure voice, extra storage | Optional (Part B) |

---

## Part A — What is left for you

Checked against the live system on 24 November 2026. Already done: YouTube,
Facebook and Instagram connected and publishing; the test posts reviewed; the
monthly AI budget set and Claude allowed to receive personal knowledge;
Backblaze B2 storage; database update 0030.

### Step 0 — Turn on the nightly database backup (5 min, important)

Every night a full copy of the database is saved, encrypted, on the
repository's `backup` branch (the last 30 nights). See `docs/BACKUP.md`.

- [ ] GitHub → **Settings → Secrets and variables → Actions → New repository
      secret** → `SUPABASE_DB_URL`: Supabase → **Connect** → **Session
      pooler** → copy the string, with your database password in it.
- [ ] Same place → `BACKUP_PASSPHRASE`: 20+ random characters from your
      password manager. Keep it there: without it no backup can be opened.
- [ ] GitHub → **Actions → database-backup → Run workflow** once; the System
      check then shows when the last backup was saved.

### Step 0b — Cap Claude's daily spend (1 min)

- [ ] AI Gateway → **Anthropic (Claude)** → Requests per day **100**,
      Requests per minute **5** → Save. That keeps a day near $10; after the
      cap the free models carry on until midnight UTC.
- [ ] AI Gateway → **NVIDIA NIM** → switch off `google/gemma-3-12b-it` (no
      longer offered on your account).

### Step 1 — Add one more free AI provider (5 min, recommended)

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

The start-to-end test made real posts that wait for your approval:

- [ ] **Posts** → *Give your AI agent one job* (a video with the new
      word-by-word captions and the male voice).
- [ ] **Posts** → *Five automations to set up this weekend* (a carousel of
      seven slide images).
- [ ] **Posts** → *Brief your AI instead of asking it*: this is the video you
      reported as having no pictures. It is waiting for the free picture
      allowance and is rebuilt with pictures by itself after midnight UTC
      (5:30 am in India). See B2.
- [ ] **Posts** → the two posts made from the sample footage: one cut from a
      raw take, one silent video narrated in Hindi with your female voice.

Approve, edit or delete them. Nothing is published by the test.

### Step 3 — Connect your YouTube channel (2 min)

You have added yourself as a test user, which is all Google needs while the
project stays in *Testing*.

- [ ] In the app: **Channels** → **Connect YouTube** → sign in with the Google
      account that owns the channel. On the screen *Google hasn't verified this
      app* choose **Continue**.
- [ ] **System check** → the YouTube line turns to *Working*.

What to expect in *Testing*: Google ends the sign-in 7 days after it is made.
The Channels page shows the exact date, you get a notification the day before,
and **Connect again** there renews it in a few seconds. If it lapses, nothing
is lost: posts wait, and can be retried after you connect again.

To end the weekly sign-in the project has to leave *Testing*, which is
optional and described in B3.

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

The free allowance is 10,000 units a day, enough for roughly a dozen videos,
and renews at midnight UTC (5:30 am in India).

**When an AI picture cannot be had, a free stock photograph is used instead.**
Each scene is searched for by its topic (money, family, travel, a laptop at a
desk and so on). This needs nothing from you: two libraries need no key or
account and give only photographs free of any licence condition (public
domain and CC0):

- **Openverse**: modern tall stock photographs (from StockSnap).
- **Wikimedia Commons**: its collections of modern stock photographs (about
  31,000 from Unsplash and 6,200 from Pixabay, from the years those sites
  published under CC0).

The app's own server makes the searches and keeps each answer for a day, so
the same few searches rarely reach a library twice. The post's page lists the
photographers.

- [ ] *Recommended, free, about 2 minutes each, for a much larger choice:*
      **Pexels**: https://www.pexels.com/api → sign up → **Your API key** →
      copy it. **Pixabay**: https://pixabay.com/api/docs/ → sign up → the key
      is shown on that page under "Parameters" → copy it.
      **Where they go:** Vercel → project → **Settings → Environment
      Variables** → add `PEXELS_API_KEY` and `PIXABAY_API_KEY` → **Redeploy**.
      They are then searched first (Pexels: 200 searches an hour; Pixabay: 100
      a minute).
- [ ] To use AI pictures and your own media only, add the Vercel variable
      and the GitHub repository *variable* `STOCK_PHOTOS` with the value `off`.

Order for every scene: your own photo or clip → an AI picture → a stock
photograph (Pexels, Pixabay, Openverse, Wikimedia). Only if all of them fail
does a video wait:
- if a photo library only asked the app to slow down, the video is tried
  again **within the hour** (up to six times);
- otherwise it waits for the AI allowance to renew at midnight UTC.

Either way the post says so and has a **Build it now without pictures**
button. **System check → Pictures in videos** shows what the latest video
used, and the worker's log lists what each library answered.

### B3 — Auto-publishing to YouTube

*Free.*

- [ ] https://console.cloud.google.com → create a project → **APIs & Services →
      Library** → enable **YouTube Data API v3**.
- [ ] **APIs & Services → OAuth consent screen** (it opens *Google Auth
      Platform*) → *External* → fill in the app name and your email.
- [ ] **Google Auth Platform → Audience → Test users → Add users** → the Gmail
      address that owns the channel. The project stays in *Testing*, which
      needs no review by Google.
- [ ] **Credentials → Create credentials → OAuth client ID** → *Web
      application* → **Authorised redirect URI:**
      `https://social.rupash.indevs.in/api/social/youtube/callback` → Create.
- [ ] **Where it goes:** Vercel → add `GOOGLE_CLIENT_ID` and
      `GOOGLE_CLIENT_SECRET` → **Redeploy**.
- [ ] The app → **Channels** → **Connect YouTube**.

**"Access blocked: … has not completed the Google verification process"**
means the Google account you signed in with is not on the list of test users:
add it (third step above) and connect again.

**Leaving Testing (optional).** In *Testing* Google ends the sign-in every 7
days. To end that, the project must be *In production*, and before Google
allows it, it checks four things. The app now provides the first two; the
other two are yours:

| Google's check | Where it stands |
| --- | --- |
| A home page anyone can read, that says what the app does | Done: the app's address shows it to a signed-out visitor |
| A privacy policy on the same address, with enough detail | Done: `/policy` (and terms at `/terms`). Add your contact email in **Settings → Public pages** |
| Proof that the address is yours | Yours: Google Search Console, below |
| A logo that is your brand's own | Yours: upload your brand's square logo on Google's Branding page |

- [ ] **Settings → Public pages**: enter a contact email (it is shown in the
      privacy policy) and note the name shown there.
- [ ] https://search.google.com/search-console, signed in with the **same
      Google account that owns the Cloud project** → **Add property** → *URL
      prefix* → `https://social.rupash.indevs.in` → method **HTML tag** →
      copy the line it shows → paste it in **Settings → Public pages → Google
      Search Console code** → **Save** → back in Search Console press
      **Verify**.
- [ ] Google Cloud → **Google Auth Platform → Branding**: *App name* exactly
      as on the public pages; *logo*: your brand's own square logo, 120 by 120
      pixels (Brand Brain → Brand Kit has it); *Application home page*
      `https://social.rupash.indevs.in`; *Privacy policy*
      `https://social.rupash.indevs.in/policy`; *Terms of service*
      `https://social.rupash.indevs.in/terms`; *Authorised domain*
      `social.rupash.indevs.in`. Save.
- [ ] Wait a day after Search Console verified the address. Then on the
      Branding page choose **I have fixed the issues → Proceed**. When the
      branding is accepted: **Audience → Publish app**.

One uncertainty: Google's pages do not say whether an address ending in
`vercel.app` is accepted as yours. If it is refused, the only remedy is a web
address of your own, which costs money; staying in *Testing* with the weekly
**Connect again** remains the free way, and the app is built to make that
painless.

Videos are uploaded as public. Google's documentation currently says uploads
from a project it has not reviewed are not held as private; look at your first
upload on YouTube to confirm.

### B4 — Auto-publishing to Facebook and Instagram

*Free. No registered business and no business portfolio are needed.* Meta's
**Business verification** and **App Review** are needed only when people other
than you use the app. You are its admin and it posts only to your own Page and
Instagram account, so neither applies: on the **Requirements** screen of
Meta's app creation, press **Next**.

Everything is set up in one Meta app at developers.facebook.com, and you sign
in with Facebook. Instagram is connected **through your Facebook Page**: one
button, **Connect Facebook + Instagram**, connects both.

**Facebook Page (about 15 minutes).** Facebook posts to a **Page**, not a
personal profile. If you have none, create one free (Facebook → Pages →
Create new Page).

- [ ] https://developers.facebook.com → **My Apps → Create app**.
      *App details*: a name and your email. *Use cases*: **Manage everything
      on your Page** and **Manage messaging & content on Instagram**.
      *Business*: **I don't want to connect a business portfolio yet**.
      *Requirements*: **Next**. *Overview*: **Go to dashboard**.
- [ ] **Use cases → Manage everything on your Page → Customise** → add
      `pages_manage_posts` and `pages_read_engagement`. A permission the app
      asks for that is not added here makes Facebook show "Invalid Scopes".
- [ ] **Facebook Login for Business → Settings → Valid OAuth Redirect URIs:**
      `https://social.rupash.indevs.in/api/social/meta/callback`.
- [ ] **App settings → Basic**: App icon (Brand Kit → Channel covers →
      *App icon for Meta*, 1024 × 1024); Privacy Policy URL
      `https://social.rupash.indevs.in/policy`; Terms of Service URL
      `https://social.rupash.indevs.in/terms`; User data deletion →
      instructions URL `https://social.rupash.indevs.in/data-deletion`;
      a category; your contact email. Copy the **App ID** and **App secret**.
- [ ] **Where it goes:** Vercel → add `META_APP_ID` and `META_APP_SECRET` →
      **Redeploy**.
- [ ] **Publish → Go live.** While the app is in Development mode, Meta shows
      the posts it makes only to people with a role on the app (you); after
      Go live everyone sees them. Meta's guide says an app used only by people
      with a role on it needs no review.
- [ ] The app → **Channels** → **Connect Facebook Page** → choose your Page on
      Facebook's screen.

**Instagram (about 5 minutes, after the Facebook steps).**

- [ ] Your Instagram must be a professional account, **Creator** or Business,
      both free (Instagram → Settings → Account type and tools).
- [ ] Link it to your Facebook Page: Facebook → your Page → **Settings →
      Linked accounts → Instagram → Connect account**.
- [ ] **Use cases → Manage messaging & content on Instagram → Customise → API
      setup with Facebook login → Permissions** → add `instagram_basic` and
      `instagram_content_publish`.
- [ ] Channels → **Connect Facebook + Instagram** → on Facebook's screens choose
      your Page **and** your Instagram account → Save. Both then show as
      connected, each with its own **Disconnect** button.

*Only if your Meta app also offers "API setup with Instagram login"*:
Instagram can instead sign in on its own, with no Facebook Page. Add
`instagram_business_basic` and `instagram_business_content_publish` there; under
**Set up Instagram business login → Business login settings → OAuth redirect
URIs** add `https://social.rupash.indevs.in/api/social/instagram/callback`;
copy the **Instagram app ID** and **Instagram app secret** into Vercel as
`INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`; redeploy; Channels → **Connect
Instagram**. The app then renews Instagram's access by itself. Meta's "Unified
Login" needs a business portfolio and is not used.

If a connection does not appear on Channels, the Facebook or Instagram card
says what happened to your last attempt: Facebook's own words if it refused,
or that Facebook never sent you back (it then shows its reason on its own
page: "Invalid Scopes", "URL blocked", "Feature unavailable").

What is published: a short video goes out as a Reel on Instagram and a video
on the Page; a carousel goes out as its slide images (Instagram takes up to 10).
If you remove the app in Facebook's or Instagram's settings or change your
password, Channels and the System check say so, and **Connect again** restores
it. X (Twitter) is not offered, because posting there needs a paid plan.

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

Nothing to set up for a voice to work. Four free engines run on the worker,
each installed only when it is needed:

| Engine | Used for | Account needed |
| --- | --- | --- |
| Built-in (Kokoro) | English and Hindi; the default | No |
| Second engine (Pocket TTS) | Nine more English voices; your own voice | No for its voices; yes for your own voice (below) |
| Hindi and Hinglish voice (Indus Pocket TTS, "Inaya") | One female voice trained on everyday spoken Hindi with English words mixed in | No |
| Safety net (Piper) | Records only if the built-in voice cannot | No |

- [ ] **Settings → Voice**: press Play on the samples, choose one voice for
      English and one for Hindi, **Save voice**. The default is the Indian male
      voice. To hear a new choice on an existing post, open the post and press
      **Regenerate voiceover**.
- [ ] To see that every engine records on your worker: **System check →
      Check the voice engines**. It takes about five minutes; then press
      **Check again** and read the three voice lines under stage 5.

The Hindi and Hinglish voice is listed with the Hindi voices. It expects Hindi
in Devanagari and English words in Latin letters ("आपका payment successful
हो गया है"). It is for Hindi posts only; English posts keep the English voice
you chose. Its model is by Indus Labs (CC-BY-4.0, built on Kyutai's Pocket
TTS): the worker downloads one fixed version and checks every file before
using it.

In Hindi a speaker's own verbs differ for a man and a woman (दिखाऊँगा,
दिखाऊँगी). The writer is told whose voice will read the post, and every Hindi
script is matched to the chosen voice again just before it is recorded, so a
female voice never reads a man's wording (and the other way round). Only verbs
the speaker says about themselves are changed.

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
- [ ] Check it: **System check → Check the voice engines**, wait about five
      minutes, press **Check again**. The line **Your own voice (optional)**
      under stage 5 turns to *Working*. If it says copying failed, the account
      behind the token has not accepted the terms on the model's page yet.

Until all the steps are done, posts are recorded with the built-in voice, so
nothing stops working. This part could not be tested without your token.
Hindi posts keep their Hindi voice: the second engine speaks English only.

### B8 — Auto-publishing to LinkedIn

*Free, about 10 minutes. No business is needed.* Posts go to your **own
LinkedIn profile**: videos as video posts, carousels as one post of their
slide images (2 to 20). LinkedIn's "Share on LinkedIn" permission is open to
every developer without review. A LinkedIn **Company Page** is not offered:
LinkedIn opens posting to Pages only to registered organisations, after a
review, with a business email address.

- [ ] **Database, once:** Supabase → SQL Editor → paste and run
      `supabase/migrations/0029_linkedin.sql`. (It also lets each post keep the
      address of the live post on every channel.)
- [ ] https://www.linkedin.com/developers → **Create app**: a name, your logo
      (Brand Kit → Channel covers → Profile picture), the privacy policy
      address `https://social.rupash.indevs.in/policy`. If the form asks
      for a LinkedIn Page, choose yours, or create a free one from its link.
- [ ] The app → **Products** → request **Share on LinkedIn** and **Sign In with
      LinkedIn using OpenID Connect**.
- [ ] **Auth → Authorized redirect URLs for your app** → add
      `https://social.rupash.indevs.in/api/social/linkedin/callback`.
- [ ] **Auth** → copy the **Client ID** and **Primary Client Secret** →
      Vercel → add `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` →
      **Redeploy**.
- [ ] The app → **Channels** → **Connect LinkedIn**.
- [ ] On each post you want there, tick **LinkedIn** under Platforms, then
      **Schedule to publish**.

LinkedIn ends every sign-in 60 days after it is made and gives ordinary apps
no way to renew it. Channels shows the date, you are reminded the day before,
and **Connect again** starts a fresh 60 days.

### Where a post went

Each post's page has a **Channels** box: one line per channel with
*Scheduled for …*, *Published ✓* with the time, or *Failed* with the reason,
and **Open the post ↗** to see it live. The line above them says, for
example, "Published on 3 of 4 channels: YouTube, Instagram, LinkedIn". The
**Posts** list shows the same as a badge ("On 3 of 4"). When every channel
has published it, the post itself turns **Published**. If one channel failed,
**Reschedule** tries only that one again: a channel that already has the post
is never sent it twice. The address of the live post is kept once
`0029_linkedin.sql` has been run; before that, links are shown for YouTube,
Facebook and LinkedIn but not for Instagram.

---

## Part C — Check the system yourself

Open **System check** in the app menu (above Settings). It looks at the live
system every time it opens and groups the result into six stages.

- [ ] **Check again** re-reads everything: database, timers, worker, models,
      voice, videos, slides, schedule and publishing. It only reads.
- [ ] **Test an AI model now** sends one small question to your models, best
      first, and reports which one answered and how fast.
- [ ] **Run the start-to-end test** makes one real video post and one real
      carousel from the ready-made library, and edits two sample recordings,
      through the same workers as any post. Nothing is published. It takes
      about five minutes; press **Check again** to watch the six steps turn
      green.
- [ ] **Check the voice engines** asks the worker to install every voice
      engine and record a sentence with each. The result appears under stage 5
      as three lines: *Chosen voices*, *Voice engines on the worker* and *Your
      own voice (optional)*. Anything you still need to do is written there.

Each line is marked *Working*, *Needs attention*, *Not working* or *Optional,
not set up*, and anything that needs attention says what to do.

### Channel covers and profile texts

- [ ] **Brand Brain → Brand Kit → Channel covers**: choose one of three
      designs, adjust the line and topics, **Save**, press **Keep these covers
      in my Brand Kit**, then **Download** each image and upload it where the
      page says: a YouTube banner, a Facebook cover, an X
      header, a LinkedIn banner, a profile picture, Instagram highlight covers
      and the 120 by 120 logo Google's Branding page asks for.

They are part of your Brand Kit and are drawn from it (logo, colours, tagline,
handle), so they match one another, and the words sit inside the part of each
image that every device shows. Keeping them stores every size in the Media
library as the kit's own files and makes the YouTube banner the kit's
"Cover / banner". A profile picture you chose yourself is never replaced. When
the Brand Kit changes, the page says the kept set is out of date: press
**Keep them again**.

- [ ] On the same page, under **Profile texts**: read the description, bio
      and keywords written for YouTube, Instagram, Facebook, X and LinkedIn,
      edit what you wish, **Save**, then press **Copy** on each and paste it
      where the page says.

The texts are written from your Brand Kit (tagline, mission, audience,
topics, handle, links), each within its platform's length. **Have my AI
writer draft them** gives a livelier version; each text of the draft is
checked, and one that is missing, far too long, or says something your kit
does not hold (an email or web address, another channel, how often you post,
follower numbers, awards, years of experience) is replaced by the kit's own
wording, and the page says why. To have a contact address, your other
channels or a posting rhythm in these texts, add them first: the contact
under **Settings → Public pages**, the links to your channels in the **Brand
Kit**, and the rhythm in the covers' **short note beside your handle** (for
example "New videos every week"). The lengths used are the widely documented
ones, on
the short side; if a platform's own counter says a text is too long, shorten
it there.

### When an AI model fails

Every task has an ordered list of models. If one fails, is too slow or is
over its free limit, the next is tried, across all providers. Every answer
and failure is remembered: models that answered recently go first. The models
are also asked a one-word question twice a day, so this is known before real
work arrives.

- [ ] **AI Gateway → Test every model now** shows which models answer right
      now and how fast, and moves the working ones to the front.
- [ ] **AI Gateway → Agent team → Model routing** lists, per agent, your own
      order and then every other switched-on model, which is tried
      automatically. A model you switch on later joins by itself. Paid models
      (Claude) are marked and are skipped while the monthly AI budget is $0.

### Editing your own footage

- [ ] **Brand Brain → Media library** → upload a video you recorded → open
      **Make a short from this video** on it → choose how it should be edited,
      say in a sentence or two what the video is and why you recorded it, and
      press **Start editing**. A post is created and the worker edits the
      footage; a notification tells you when it is ready.

| Choice | What happens | AI used |
| --- | --- | --- |
| Decide for me | If you are speaking, as "Keep my voice". If nobody speaks, as "Watch it and narrate" | As below |
| Keep my voice | The recording is listened to; talk about the recording, false starts and repeated sentences are dropped; the strongest sentences are kept in the order you said them; captions follow your words | Speech recognition (free, runs on the worker), then your writer model chooses the sentences. With no model answering, fixed rules choose |
| Watch it and narrate (ignore the sound) | The video is cut into its shots. A model that can see looks at a frame from each. Your writer turns what it saw, and what you wrote about the video, into one line per clip. The voice chosen in Settings reads the lines, each clip is made to last as long as its line, and captions follow the voice. The original sound is not used | A model that can see, then your writer model |
| Clips and music only | The best shots joined to music, no words | None |

Whatever the choice, the clips are saved to the Media library with
descriptions, your watermark and music are added, and the post waits for your
approval.

What you write about the video matters most for a narration: the model only
sees still frames, so it knows what is in the picture but not why you filmed
it. If no model can look at the frames, the voiceover is written from your
note alone and the post says so. If there is no note either, or no writer
answers, nothing is made up: you get the montage with music, and the post
says why.

To change the words of a narration: open the post, edit the script (keep one
paragraph for each clip), save, and press **Edit the footage again**. Your
words are then read over the same clips. Pressing it without changing the
script has a new voiceover written.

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

- Publishing to YouTube (the channel is not connected yet: Step 3) and to
  Facebook and Instagram (not set up).
- The Hindi and Hinglish voice (Inaya) in a full post: it records on your
  worker (System check → Voice engines), but your Hindi choice is the built-in
  female voice, so no post has used it yet. To use it: Settings → Voice →
  Hindi → *Hindi and Hinglish, female (Inaya)*.
- Copying your own voice: it needs your Hugging Face token (B7).
- A video picked up again after the picture allowance renews: the waiting
  part was seen on the live system. With stock photographs as a stand-in, a
  video now rarely has to wait at all.
- A complete AI-written post saved to the evergreen bank: the writing and
  review steps now run on the live system, but with one slow model answering
  a full cycle has not yet finished inside the hosting time limit. Step 1
  above is what makes this dependable.
- A long, large raw video of your own: the footage tests used small samples.
