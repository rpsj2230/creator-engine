# Creator Engine — Setup Checklist

Do these in order. Each phase builds on the one before. Items marked **(optional)**
can be skipped for now; everything else is needed for the full write → voice →
video → review flow to run on its own.

Legend: 🟥 required · 🟦 optional · ⏱️ ~time

---

## Phase 1 — Database migrations 🟥 ⏱️ 10 min

Run the SQL migration files in **Supabase → SQL Editor**. The foundation files
(`0001`–`0014`) are already applied if the app loads. The recent ones below are
the ones to apply now, **in order**.

Where: Supabase dashboard → your project → **SQL Editor** → **New query** →
paste the file contents → **Run**.

- [ ] `0015_brand_kit_avatar.sql`
- [ ] `0016_strong_agents.sql`
- [ ] `0017_model_priority.sql`
- [ ] `0018_agent_routes.sql`  ← per-agent model routing
- [ ] `0019_seed_agent_routes.sql`  ← auto-fills routing for all agents (run after 0018)
- [ ] `0020_social_publishing.sql`  ← only if you want auto-publishing (Phase 12)
- [ ] `0021_brand_kit_music.sql`  ← optional background-music track
- [ ] `0022_evergreen_bank.sql`  ← evergreen bank + the "Written by AI / no AI" label

Notes:
- The files live in the repo under `supabase/migrations/`. Open each, copy all of
  it, paste, Run.
- If a migration errors with **“already exists”**, it was already applied — skip it
  and move to the next.
- `0019` is safe to re-run later (after you enable more models) to fill any agents
  still on automatic routing.

---

## Phase 2 — Vercel environment variables 🟥 ⏱️ 10 min

Where: Vercel → your project → **Settings → Environment Variables**. Add each,
scope **Production** (and Preview if you use it), then **redeploy** at the end.

Required:
- [ ] `SUPABASE_SECRET_KEY` — Supabase → Project Settings → **API keys** → the
      **secret / service_role** key. (Powers the AI gateway, background queue, and
      the video render routes.) Never prefix with `NEXT_PUBLIC`.
- [ ] `CRON_SECRET` — any long random string (e.g. run `openssl rand -hex 32` or use
      a password generator). Used to authenticate the background workers.

Confirm these two are present (they’re public, pre-filled in `.env.example`):
- [ ] `NEXT_PUBLIC_SUPABASE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Optional (add later when you want them):
- [ ] `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` 🟦 — Azure voice (see Phase 9).
- [ ] `DISABLE_FREE_TTS=1` 🟦 — only if you want Azure-only voice (no free fallback).
- [ ] `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` 🟦 — only for Google Drive storage.
- [ ] `BOX_CLIENT_ID` + `BOX_CLIENT_SECRET` 🟦 — only for Box storage.

- [ ] **Redeploy** after adding variables (Vercel → Deployments → ⋯ → Redeploy),
      so the new values take effect.

---

## Phase 3 — AI provider keys (in the app) 🟥 ⏱️ 10 min

Where: the app → **AI Gateway** (`/ai`).

- [ ] For each provider you use (OpenRouter, NVIDIA, Groq, …): open it → **paste the
      API key → Save**. Keys are stored encrypted in Supabase Vault.
- [ ] On each provider, click **Sync models**, then **enable** the strong models you
      want (the list already marks strong vs fast).
- [ ] (optional) **Agent team** (`/ai/agents`) — routing is pre-filled by Phase 1’s
      `0019`. Tweak the per-agent order only if you want to.

Get free keys from: OpenRouter (openrouter.ai), NVIDIA NIM (build.nvidia.com),
Groq (console.groq.com) — all have free tiers.

---

## Phase 4 — Approve the Brand Constitution 🟥 ⏱️ 5 min

Agents refuse to run without an approved Constitution.

Where: the app → **Brand Brain** (`/brain`).

- [ ] Review the Brand Constitution → **Approve** the current version.
- [ ] (optional) Review pillars and personal knowledge while you’re there.

---

## Phase 5 — Brand Kit (logo + watermark) 🟥 ⏱️ 10 min

The watermark is overlaid on every generated video; without it, videos render
clean but unbranded.

Where: the app → **Brand Brain → Brand Kit** (`/brain/kit`).

- [ ] Upload your **logo** and a **transparent watermark** (PNG).
- [ ] (optional) Set colours, fonts, watermark position/size/opacity — defaults are
      fine (cyan/navy/white, bottom-right).
- [ ] (optional) Upload a cover and avatar.

---

## Phase 6 — Storage 🟥 ⏱️ 10 min

Generated voiceovers and videos need somewhere to live. Easiest: do nothing and
use the built-in Supabase bucket (1 GB free). For more room, connect a target.

Where: the app → **Storage** (`/storage`).

- [ ] Either rely on the default Supabase bucket (fine to start), **or** connect a
      target: **Cloudflare R2** (10 GB free) or **Backblaze B2** (10 GB free).
- [ ] For R2/B2: create a bucket + access key in their console, then add it in
      **Storage → Add target** (endpoint, region, bucket, key, secret).

Tip: an S3 target (R2/B2) is preferred for the final MP4 output.

---

## Phase 7 — App settings 🟥 ⏱️ 3 min

Where: the app → **Settings** (`/settings`).

- [ ] Set the **App URL** to your Vercel production URL (e.g.
      `https://your-app.vercel.app`) so links and OAuth redirects work.
- [ ] Confirm **primary language** (Hindi, already set), **timezone**, and languages.

---

## Phase 8 — GitHub Actions (background workers) 🟥 ⏱️ 10 min

Workflows already in the repo: **content-worker** (writes/queues posts),
**video-renderer** (assembles MP4s), **publisher** (auto-publishing) and
**evergreen-bank** (tops up the evergreen reserve twice a week). They all use the
same two secrets.

Where: GitHub repo → **Settings → Secrets and variables → Actions → Secrets** tab.

- [ ] `APP_URL` — your Vercel production URL (same as Phase 7).
- [ ] `CRON_SECRET` — **the same value** you set in Vercel (Phase 2).
- [ ] Make sure **Actions are enabled** for the repo (repo → **Actions** tab → enable
      if prompted).

Check: repo → **Actions** → run **video-renderer** manually once (**Run workflow**)
to confirm it’s green.

---

## Phase 9 — Azure Speech for best voice quality 🟦 ⏱️ 15 min

Voice already works free (Edge fallback). Do this only for top quality. The Free
**F0** tier is free every month (no 12-month limit); a card is required to create
the account (≈$1 refundable hold).

- [ ] Create an Azure account (portal.azure.com) — needs a card for verification.
- [ ] Create a **Speech** resource → **Pricing tier = Free F0** → Region
      **Central India** (or nearest).
- [ ] Copy **Key 1** and the **Region** short name (e.g. `centralindia`).
- [ ] Add `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in Vercel (Phase 2) → redeploy.
- [ ] (optional) Set a **$0 budget alert** in Azure → Cost Management to be safe.

---

## Phase 10 — Offline voice (Kokoro / Piper) 🟦 ⏱️ 5 min

A fully offline voice that only engages if both Azure and Edge fail (a rare safety
net). Off by default. **Kokoro** is preferred (better English); Piper is an
alternative.

Where: GitHub repo → **Settings → Secrets and variables → Actions → Variables** tab.

- [ ] `ENABLE_KOKORO` = `true` (the English model downloads automatically).
- [ ] (optional) `KOKORO_VOICE_EN` / `KOKORO_VOICE_HI` to choose voices
      (defaults `af_heart` / `hf_alpha`).
- [ ] (alternative) `ENABLE_PIPER` = `true` + optional `PIPER_HI_MODEL_URL` for a
      Hindi Piper voice. If both are enabled, Kokoro is used.

---

## Phase 11 — AI images for media-less scenes 🟦 ⏱️ 10 min

When a scene has none of your clips/images, the renderer can generate a relevant
image (Cloudflare Workers AI, free tier) instead of a plain caption card.

- [ ] Create a Cloudflare account (dash.cloudflare.com) — no card needed for Workers AI free tier.
- [ ] Get your **Account ID** (dashboard right sidebar) and create an **API token**
      with the **Workers AI** permission (My Profile → API Tokens → Create Token).
- [ ] Add GitHub repo **secrets**: `CF_ACCOUNT_ID` and `CF_API_TOKEN`
      (Settings → Secrets and variables → Actions → Secrets).
- [ ] (optional) Variable `CF_IMAGE_MODEL` to change the model
      (default `@cf/black-forest-labs/flux-1-schnell`).

Without these, media-less scenes simply render as branded caption cards.

## Phase 12 — Auto-publishing connectors 🟦 ⏱️ 30–60 min + review wait

Optional. Lets approved posts auto-publish on their scheduled date. You can skip
all of this and use the $0 path (Schedule → Download kit → post by hand).

First: **run migration `0020_social_publishing.sql`** (Supabase SQL Editor).

**YouTube** (free, but uploads are private until Google audits the project):
- [ ] In Google Cloud Console, enable **YouTube Data API v3** on the same project
      as your OAuth client; add scope `youtube.upload` to the consent screen.
- [ ] Ensure `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` are in Vercel (same ones
      Drive can use) and the redirect URI `https://<your-app>/api/social/youtube/callback`
      is added to the OAuth client.
- [ ] In the app → **Publishing** → **Connect YouTube**.

**Facebook + Instagram** (needs a Meta app + App Review):
- [ ] Create a Meta app (developers.facebook.com), add **Facebook Login**, and the
      redirect URI `https://<your-app>/api/social/meta/callback`.
- [ ] Add `META_APP_ID` + `META_APP_SECRET` in Vercel (optional `META_GRAPH_VERSION`).
- [ ] Your Instagram must be a **Business/Creator** account linked to a Facebook **Page**.
- [ ] Submit the app for **App Review** of `pages_manage_posts`,
      `instagram_content_publish` (and related) — required before it works live.
- [ ] In the app → **Publishing** → **Connect Facebook + Instagram**.

**Turn on the publisher:**
- [ ] The `publisher` workflow is already in the repo; it uses the same `APP_URL`
      and `CRON_SECRET` secrets as the other workers (Phase 8). Make sure Actions
      are enabled.

Notes: **X (Twitter)** is not offered — its posting API requires a paid tier.
**WhatsApp** posts via Meta cross-posting from Facebook/Instagram. For auto-publish,
the video must be on Supabase or S3-compatible storage (a public URL) — not Drive/Box.

## Phase 13 — Reconnect the Supabase connector (for Claude) 🟦 ⏱️ 2 min

So I can run database tasks directly (e.g. curate agent routing precisely, inspect
data) instead of sending you SQL files.

- [ ] Reconnect the Supabase connector in this Claude session’s connectors.

---

## Done — what runs automatically after this

1. The Campaign Strategist proposes next month’s campaigns on the 1st.
2. You approve an idea → posts are written and reviewed in the background.
3. Each post is voiced (free) → the renderer assembles a branded 9:16 MP4 within
   ~20 minutes → you get a notification to review and approve.

Still to build (tell me when you want them): month scheduling + download-kit export
(the $0 publishing path), AI image generation for media-less scenes (needs a
Cloudflare token), and per-scene clip trimming/colour grading.
