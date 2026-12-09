# Creator Engine

An AI-powered creator business engine. Each brand (for example *The NRI Techie*) has its own Brand Brain, content strategy, agent instructions and budget. Nothing about a brand's niche is hard-coded: pillars, shares, languages, agent instructions and model routing are all data that the owner edits in the app.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Accounts, multi-brand, Brand Discovery, Brand Brain (versioned Constitution, pillars, personal knowledge, change history), notifications, installable PWA | Built and tested |
| 2 | AI gateway: providers, encrypted keys, model routing and fallback, quota and budget limits, call ledger, 12-agent team with per-brand instructions | Built and tested; live calls need the server key and provider keys below |
| 3 | Research sources (RSS, Atom, news topics), daily collection, trend radar, idea library | Built and tested. AI topic scoring and strategy selection not started |
| 4 | Write, review and revise loop: scriptwriter, independent critic, fact checker, brand editor, 100-point score, three attempts | Built; logic tested with simulated agents. Not yet run against real models |
| 5 | Images and automated video | Not started |
| 6 | Monthly planning by pillar share, content calendar, editing with version history, single and bulk approval, version locking | Built and tested |
| 7 | Publishing to social platforms | Not started |
| 8 | Analytics, monetisation, learning | Not started |
| 9 | Hardening and monitoring | Not started |

Screens exist only for what works. Later modules are added when they are functional.

## Stack

- Next.js 16 (App Router, TypeScript, Tailwind), deployed on Vercel in Mumbai (`bom1`, see `vercel.json`)
- Supabase in Mumbai (`ap-south-1`): Postgres with row-level security, Auth, Vault for API keys
- Every AI provider is reached through one OpenAI-compatible client, so adding a provider needs no code

## Setup

1. Copy `.env.example` to `.env.local`. The two public values are already filled in.
2. Add `SUPABASE_SECRET_KEY` (Supabase dashboard → Project Settings → API keys → secret key). It is used only on the server to read provider keys from the vault and to write the AI call ledger. Never expose it to the browser.
3. `npm install`, then `npm run dev`.

On Vercel, set the same three variables for Production and Preview, plus `CRON_SECRET` (any long random string). Vercel sends it when it calls the daily research collection at `/api/cron/research` (see `vercel.json`).

In Supabase → Authentication → URL Configuration, set **Site URL** to the deployed address and add `<address>/auth/callback` to **Redirect URLs**, so the sign-up confirmation email returns to the app.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Local development |
| `npm run build` | Production build |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests (routing rules, brand-context completeness, provider client, Constitution proposal, feed parsing, month planning, quality loop) |

## How the pieces fit

- **Brand Brain** (`supabase/migrations/0001`, `src/app/(app)/brain`): the Brand Constitution is a versioned document. Only an owner can approve a version; an approved version cannot be edited, only superseded. Every change is written to `memory_changes`.
- **Brand Discovery** (`src/app/(app)/discovery`): staged questions; any can be skipped. The proposal is assembled only from the owner's answers (`src/lib/constitution.ts`); unanswered questions become open items, never guesses.
- **Brand context** (`src/lib/ai/context.ts`): every agent call starts by loading the approved Constitution, approved pillars and, where the agent needs it, verified personal knowledge. If any essential part is missing the call does not run and the owner is notified.
- **Routing** (`src/lib/ai/router.ts`): providers are tried in priority order; a provider is skipped when disabled, keyless, over its per-minute or per-day quota, or not cleared to receive personal knowledge. Paid models are blocked when no budget remains. A strong-tier task never falls back to a fast model unless the caller allows it. Reviewers can be kept off the writer's model family.
- **Gateway** (`src/lib/ai/gateway.ts`): runs an agent, falls back on failure (up to four attempts on automatic routing, up to ten when the agent is pinned to an explicit route) and records every attempt in `ai_calls` with latency, tokens and cost.
- **Keys** (`supabase/migrations/0003`): saved through `set_ai_provider_secret` into Supabase Vault; readable only by the service role.

## Database migrations

SQL lives in `supabase/migrations` and has been applied to the hosted project in order. Apply new files in sequence.
- **Research** (`src/lib/research`, `supabase/migrations/0004`): each brand follows feeds and news topics. Items are collected daily and on demand, de-duplicated by link, and keep their source link and date. Only public https addresses are fetched. Items become ideas in the idea library, tagged with a pillar.
- **Monthly planning** (`src/lib/content/planner.ts`): the requested number of pieces is split across approved pillars in proportion to their shares and spread over the month, alternating top-level pillars. Only real ideas are used; a pillar with too few ideas is reported as a gap, never filled with invented topics.
- **Quality loop** (`src/lib/content/produce.ts`, `quality.ts`): the scriptwriter drafts; an independent critic (on a different model family), a fact checker and the brand editor review; the draft is revised up to three times. 85 or more with no blocking issue is eligible for approval; an unsupported claim, a fabricated experience, a copyright risk or a policy violation blocks approval whatever the score. A reviewer reply that cannot be read is never treated as a pass.
- **Approval** (`supabase/migrations/0005`): enforced by a database trigger, so no code path can bypass it. Only the owner can approve; empty content, a blocking issue or a reviewed score under 85 cannot be approved; changing the words of approved content withdraws the approval; only approved content can be published; published content cannot be changed. Agents and scheduled jobs cannot approve.

## Storage pool

Media is kept in one or more **storage targets** connected per brand under **Storage** (owner only). The library shows them as one, and each new file goes to the target with the most room.

- **Supported:** Cloudflare R2, Backblaze B2, and any S3-compatible bucket.
- **Placement:** lower priority numbers are used first; within a priority the emptiest target wins, so files spread evenly. A target that would overflow is skipped.
- **Uploads:** the browser sends each file straight to its target with a short-lived signed URL (up to 5 GB each), so large videos never pass through the app.
- **Credentials:** access keys are encrypted in Supabase Vault, written only by brand owners, and read back only on the server.
- **Fallback:** with no target connected, media uses the built-in storage (1 GB, 500 MB per file).
- **Accounts:** connect only accounts you are entitled to. Extra free accounts created to stretch free limits breach most providers' terms.
- **Not yet supported:** Google Drive (needs a Google Cloud OAuth client), and uploads above 5 GB.

Setup order for a new database: apply `0007_campaigns_and_media.sql`, then `0008_storage_pool.sql`.

## Google Drive storage

Google Drive is an optional storage target: one Google account per user, using only the folder the app creates (`drive.file` scope).

Setup (once):
1. Google Cloud Console → create a project, enable the **Google Drive API**.
2. OAuth consent screen → External, add the scope `drive.file`, then **Publish app**. Staying in "Testing" makes refresh tokens expire after seven days.
3. Credentials → OAuth client ID → Web application → authorised redirect URI `https://<your-domain>/api/google/callback`.
4. In Vercel, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for Production and Preview, then redeploy.
5. In the app: Storage → Connect Google Drive.

Uploads go straight from the browser to Google's resumable upload address. Library files are served through `/api/media/[id]`, which checks membership before streaming the file.

Setup order for a new database: `0007` → `0008` → `0009`.

## Box storage

Box is an optional storage target: one Box account per user, with the app working only inside the folder it creates.

Setup (once):
1. Box Developer Console → create a Custom App with **OAuth 2.0 with user authentication**.
2. Under Configuration, add the redirect URI `https://<your-domain>/api/box/callback`, and enable the scope **Read and write all files and folders**. Box has no narrower scope for this kind of app, so the app's access covers the whole account, though the code touches only its own folder.
3. In Vercel, add `BOX_CLIENT_ID` and `BOX_CLIENT_SECRET` for Production and Preview, then redeploy.
4. In the app: Storage → Connect Box.

Box rotates its refresh token on every use. The app saves each new token before using it. If the save fails, the connection must be made again.

Files of 20 MB or more use Box's upload sessions, sent in parts from the browser, with SHA-1 digests. Smaller files use one request. Library files are served through `/api/media/[id]`.

Setup order for a new database: `0007` → `0008` → `0009` → `0010`.

## Automation

Brand Brain is the brand's memory: constitution, pillars, verified knowledge, media, research and storage. Campaigns draw on it. Three scheduled jobs run without you (all need `CRON_SECRET` and `SUPABASE_SECRET_KEY`):

| Job | When | What it does |
|---|---|---|
| `/api/cron/research` | Daily | Collects new items from every research source |
| `/api/cron/produce` | Daily | Writes and reviews up to three campaign posts due within two weeks |
| `/api/cron/strategy` | Monthly | Asks the Campaign Strategist for up to three campaign suggestions per brand |

The strategist reads the approved constitution, pillar shares, recent research, posts from the last six months, existing campaigns and the media library. Its suggestions wait on the Campaigns page. Accepting one creates the campaign, attaches the media it chose, follows its research topics, adds its ideas, and plans posts across its dates.

Nothing is published or scheduled without your approval. Each post still goes through approval before it appears as ready on the calendar. For a campaign you create yourself, **Generate ideas** fills it from the brief, its research and its media.

Setup order for a new database: `0007` → `0008` → `0009` → `0010` → `0011`.

## Background generation

Writing a post runs in the background, so the app doesn't wait for it. Approving a campaign or planning posts queues each post; a worker writes and reviews them in order, and you are notified when each is ready.

- **Model fallback:** each step tries the configured providers and models in priority order. If free quotas run out, the post waits and is retried within the hour; after six tries it retries at 00:30 UTC the next day. Content problems are not retried this way.
- **Worker:** `.github/workflows/worker.yml` calls `/api/cron/worker` every fifteen minutes. Add two GitHub repository secrets: `APP_URL` (your site address) and `CRON_SECRET`, the same value as in Vercel. Vercel's own scheduled jobs run daily as a backup.
- **Planning:** on the 1st of each month the strategist plans the next calendar month, so approvals and writing happen a month ahead.

Setup order for a new database: `0007` → `0008` → `0009` → `0010` → `0011` → `0012`.

## Brand Kit

Each brand has a Brand Kit (Brand Brain → Brand Kit) that defines the look of every generated image and video: logo, a transparent watermark, cover, content colours, fonts, and watermark position, size and opacity, with a live 9:16 preview. The watermark is placed by `src/lib/brand-kit/overlay.ts`, whose numbers drive both the preview and the renderer. These are the content brand's colours, separate from this app's own interface theme. Change the kit and all new media follows.

Setup order for a new database: `0007` → `0008` → `0009` → `0010` → `0011` → `0012` → `0013`.

## Voice

Each post's script is narrated with neural voices (English primary, Hindi too), chosen in the Brand Kit. When a script passes review, the voiceover is generated automatically, and the owner reviews script and voice together before approving. On the post page: a player, the scene plan, **Regenerate voiceover** (after editing the script), and **Recreate with feedback** (the AI rewrites the whole post from your note and re-voices it).

**Engines and fallback** (`src/lib/media/tts.ts`): Azure AI Speech (the Free F0 tier) is the primary engine for quality. A free fallback — Microsoft Edge's "Read Aloud" neural voices (`src/lib/media/edge-tts.ts`), the same voice ids, with no key, account or card — stands in automatically when Azure is not configured, is rate-limited (the monthly cap), or fails. The owner sees which engine produced each clip. So voiceovers work at $0 out of the box, and get Azure quality once its key is set. Set `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in Vercel to use Azure; set `DISABLE_FREE_TTS=1` to run Azure-only. The Edge endpoint is unofficial, so it is used only behind Azure.

The deepest tier is an **offline open-source voice** that runs in the render worker and only engages for a post whose online voice (Azure, then Edge) failed: the worker synthesizes an mp3, uploads it, and the post is marked voiced and then rendered (`/api/render/voice-claim` + `/api/render/voice-complete`). Two engines are supported, both off by default:

- **Kokoro** (preferred — better English, Apache-2.0; `src/lib/media/kokoro.ts` + `scripts/kokoro_tts.py`). Enable with repository variable `ENABLE_KOKORO=true`; the English model downloads automatically. Set `KOKORO_VOICE_EN` / `KOKORO_VOICE_HI` to pick voices.
- **Piper** (alternative; `src/lib/media/piper.ts`). Enable with `ENABLE_PIPER=true`; set `PIPER_HI_MODEL_URL` for a Hindi voice.

When both are enabled Kokoro is used. Scene planning, the speaking script (SSML), engine selection, and the voice helpers are pure, tested functions.

## Video assembly

Once a post has a voiceover (`render_status = 'voiced'`), the render worker assembles a vertical 9:16 MP4: each scene's clip or image is scaled to cover and cropped to frame, the caption is burned in, scenes are concatenated, the brand watermark is overlaid, and the voiceover is muxed in. The owner's attached clips/images become the scene visuals in order (cycling); scenes without media render as branded caption cards. The finished video appears on the post page for review before approval, with a **Create video** / **Re-render video** button.

FFmpeg is heavy and needs a real binary, so the render runs in GitHub Actions (`.github/workflows/render.yml`), not on Vercel. The worker (`scripts/render-worker.ts`, run with `tsx`) claims a post via `POST /api/render/claim`, downloads its assets through the cron-secret-protected `/api/render/asset/[id]`, runs FFmpeg, uploads the MP4 straight to storage (a presigned S3 PUT or a Supabase signed upload URL from the claim), and reports back to `/api/render/complete`. The FFmpeg command itself is a pure, tested function (`buildFfmpegArgs` in `src/lib/media/ffmpeg.ts`). All three routes require the same `CRON_SECRET` as the content worker; set `APP_URL` and `CRON_SECRET` as repository secrets.

The owner's clips/images are improved rather than used raw: each is scaled/cropped to the vertical frame, trimmed to the scene length, and given a subtle, consistent colour grade and sharpen (the `enhance` flag, on by default). Solid branded backgrounds are left ungraded.

Quality is a first-class goal: a quality-first encode (`libx264 -preset medium -crf 19`, 192 kbps AAC, faststart), loudness-normalized narration (`loudnorm`), and modern reel captions (large bold text with a black outline and soft shadow in the lower-third safe area). Still images get a gentle **Ken Burns** zoom, scenes are joined with short **cross-dissolves** (duration-compensated so audio never desyncs), a soft fade opens and closes the video, and an optional **background-music bed** is mixed low under the narration (see *Background music* below). The audio is always encoded as 48 kHz stereo AAC, the format YouTube, Instagram and Facebook expect. After rendering, the worker runs a **QC gate** — it checks the output is a real 1080×1920 clip with an audio track and a non-zero duration, and fails the job rather than publishing a broken file. Each of these was verified with real FFmpeg renders. Nothing is published without the owner's review either way.

On publish, an **English subtitle track** (`.srt`, built from the scene plan — `src/lib/media/srt.ts`) is uploaded to YouTube, so viewers can switch or **auto-translate** it (e.g. to Hindi) from the CC menu. Facebook/Instagram have no viewer audio switch, so Hindi there means a separate Hindi render of the post.

### Slide images

A carousel post gets one branded image per slide and an image post gets one (1080 × 1350, 4:5), drawn from the post's own words — no AI model, and no design work for the owner.

- **What goes on a slide** (`parseSlides` in `src/lib/media/slides.ts`): a carousel's first slide is the cover (with the pillar above the title), the last is the closing slide, and each one between is a point — a leading "1." becomes a large numeral, the first short sentence the headline, the rest the supporting text. An image post is its hook as a headline with a line or two beneath.
- **How it is drawn**: FFmpeg with libass (`ass` filter). libass wraps the lines, shapes Hindi correctly and falls back to another installed font for any character the brand font lacks. The worker draws the main text alone, reads its real bounding box (`bbox`), and steps the size down (`SLIDE_SCALES`) until it fits the safe band, then centres it; so text cannot run off a slide whatever the font or language. The background is a per-pixel wash in the brand's colours (identical on every slide), with the brand's accent bar, handle, slide counter and a "swipe" cue.
- **The brand mark**: the Brand Kit watermark (or logo) goes in the bottom-right corner, and — when it has a transparent background (`canGhost`) — is also drawn large, faint, whole and centred behind the text, recoloured to the text colour. A logo saved on a solid background is used in the corner only.
- **Pipeline** (migration `0025`: `content_items.slides_status`, `slides_error`, `slide_asset_ids`): the post is queued (`queueSlides`) whenever its words are written or changed — by the AI writer, a stand-in, **Use this post now**, or the owner's edit — and by the **Create the images** button. The render worker claims it at `/api/render/slides-claim`, uploads one JPEG per slide, and reports to `/api/render/slides-complete`, which records the images in order and removes the set they replace. They show on the post page and are included in the kit download (`slides/01-….jpg`). Generated slides are tagged so they are never matched as another post's visuals.
- **Fonts**: the render workflow installs Inter, Noto (including Devanagari), Roboto, Lato, Open Sans and Montserrat where available. Video captions containing Hindi now use a Devanagari font (`RENDER_FONT_HINDI`); the default caption font has no Hindi letters and would draw empty boxes.

On publish, a carousel or image post goes to Instagram (a single image or a carousel, at most 10 images) and to a Facebook Page (a photo or one multi-photo post) as its slide images (`publishInstagramImages`, `publishFacebookPhotos` in `src/lib/social/meta.ts`); videos and YouTube are unchanged.

### Background music

A bed is a quiet instrumental track under the narration, so a video does not feel empty between sentences. It is mixed at 12% of its own level (about 20 dB under the voice), fades in over the first 0.8 s and out over the last 1.5 s, and loops if the video is longer than the track.

- **Built-in tracks** (`src/lib/media/music.ts`, `public/music/*.mp3`): six original instrumental beds ship with the app, so nothing has to be uploaded or licensed. They are composed in code (`scripts/music/tracks.ts`, on the small synthesizer in `scripts/music/synth.ts`) and rendered by `npx tsx scripts/make-music.ts`, which also brings every track to the same loudness (-18 LUFS). Each loops without a seam. To add a track: add a composition, add it to `MUSIC_TRACKS`, and run the script.
- **Choice** (Brand Kit → Background music, `brand_kits.music_preset`, migration `0023`): *None*, *A suitable track for each post*, or one fixed track. Every track can be previewed on that page. An uploaded audio asset (`music_asset_id`, migration `0021`) takes priority when set.
- **Automatic choice** (`pickMusic`): among the tracks that suit the post's pillar, the one whose mood the post's own title, hook and script point to (word patterns, no AI); ties, and scripts with no telling words such as Hindi ones, rotate by post id, so a re-render always keeps its track.
- **Per post** (`content_items.music_preset`, migration `0024`): the post page shows which track the video will get and lets the owner override it for that post only (`resolveMusic`: post, then the kit's uploaded track, then the kit's choice).
- **Worker**: the claim route resolves the track and passes its key; the worker reads `public/music/<key>.mp3` from its checkout (override with `MUSIC_DIR`), falling back to the deployed app's copy. A missing bed never fails a render.

Two details in `buildFfmpegArgs` matter and are covered by tests. The music is the *first* input to `amix` and the voice the second: `amix` discards whatever its first input still has buffered when that input ends, and `loudnorm` releases its last ~3 seconds only at the end, so a voice-first mix silently cut the final words off every video with music. And `loudnorm` hands on its internal 192 kHz rate unless told otherwise, so both sides are brought to 48 kHz stereo before mixing and the output is pinned to it.

When a scene has no owner media and Cloudflare Workers AI credentials are set, the worker **generates a relevant image** for it (from the caption) instead of a plain card (`src/lib/media/image-gen.ts`). Set the repository secrets `CF_ACCOUNT_ID` and `CF_API_TOKEN` (optional `CF_IMAGE_MODEL`); without them, media-less scenes stay as branded caption cards.

## When work runs

Work starts when it is queued rather than on a timer (`src/lib/worker-dispatch.ts`): writing is started by the app calling its own `/api/cron/worker`, and a video or a set of slides by asking GitHub to start the render workflow (`GITHUB_DISPATCH_TOKEN`, a fine-grained token with *Actions: Read and write*; the repository and branch come from Vercel's own variables). Without the token nothing changes.

GitHub's `schedule` trigger proved unreliable on this repository (runs every 4 to 12 hours instead of every 15 minutes), so the clock is the database: migration `0026` uses `pg_cron` and `pg_net` to call `/api/cron/worker`, `/api/cron/publish` and `/api/cron/dispatch` every ten minutes, and the evergreen top-up twice a week. The address and password it needs are kept in Vault and set once with `select private.set_timer_secrets(url, secret)`; until then it does nothing. `/api/cron/dispatch` is the safety net that starts the render worker if anything is waiting. The GitHub schedules remain as a backup.

The render job is pinned to `ubuntu-24.04` (FFmpeg 6.1, the version every render was verified against), and the fonts it needs are bundled in `assets/fonts`.

## Posting schedule

Each brand has an audience time zone, posting days and times of day (`brands.posting_schedule`, migration `0027`; `src/lib/content/posting-schedule.ts`), edited in **Settings**. A post scheduled to publish goes out at the best free time on its date in the audience's own time (`slotFor`, `zonedToUtc`), and the month planner only uses the chosen days. The defaults suit an audience in India and are starting points, not measurements.

## Media that describes itself

Every image or video added to the Media library is described and tagged by a model that can see (`src/lib/ai/vision.ts`): the browser makes a small JPEG (a frame, for a video — `src/lib/media/thumb-client.ts`), and the owner's enabled vision-capable models are tried strongest first. Tags the owner added are kept and their own description is never overwritten; without such a model, tags come from the file name. Those tags and descriptions are how media is found later: `matchMedia` attaches fitting media to posts made without AI and offers the AI writer the best matches for each post.

## Brand identity

The Brand Kit also holds the wider identity (`brand_kits.identity`, migration `0028`; `src/lib/brand-kit/identity.ts`), and each part is applied: logo variants (the right one for a dark or light slide), a secondary colour (the slide wash), mission, audience, tone and preferred words (the writer's brief), words to avoid (the brief and a linter rule), brand hashtags and a caption sign-off (added on publish and in the kit download), an imagery style (every AI image request), plus profiles and legal lines.

## Schedule and publishing (the $0 path)

**Schedule** (`/schedule`) is one shared month calendar across every campaign, showing each approved/scheduled post on its date with a status colour. **Download month (CSV)** exports the month's posts (`/api/export/schedule`) to plan or bulk-schedule in each platform's own tools.

Each approved post has a **Download kit** (`/api/export/content/[id]`): a zip with the final video, `caption.txt`, `hashtags.txt` and `post.json` — everything needed to post by hand on any platform. After posting, **Mark as published** moves it to the published state (enforced by the database trigger: published only from approved, and published content is then immutable). CSV and kit assembly are pure, tested functions (`src/lib/content/export.ts`).

### Auto-publishing (connectors)

**Publishing** (`/publish`) connects accounts and auto-posts approved videos on their scheduled date:
- **YouTube** — Google OAuth (`youtube.upload`), resumable upload (`src/lib/social/youtube.ts`). Needs `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` with the YouTube Data API enabled. Unaudited projects upload as private until Google's audit.
- **Facebook Page + Instagram** — one Meta login (`src/lib/social/meta.ts`): FB Page video by public URL, IG Reel via container → status poll → publish. Needs `META_APP_ID`/`META_APP_SECRET`. No business verification or App Review is needed while only people with a role on the Meta app (the owner) use it: Standard Access covers them. The app must be switched to Live for its posts to be visible to everyone (in Development mode Meta shows them only to role users). IG must be a Business/Creator account on the Page, and the video must be on Supabase/S3 (a public URL). `metaAccessState` notices a withdrawn token (Meta error 190).
- **Instagram with its own login** (recommended; `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET`): Business Login for Instagram (`instagram.com/oauth/authorize`, scopes `instagram_business_basic,instagram_business_content_publish`) → short-lived token → `ig_exchange_token` (60 days) → `/me?fields=user_id,username` (`user_id` is the id published to). No Facebook Page or business portfolio is needed. The same container/publish requests run on `graph.instagram.com` (`instagramHost`). The token is renewed with `ig_refresh_token` when fewer than 45 days are left (`instagramNeedsRenewal`), at publish time and in the six-hourly check. Meta's "Unified Login" needs a business portfolio and system-user tokens, so it is not used. When these keys are set, the Facebook sign-in asks only for Page permissions.
- **LinkedIn** — the member's own profile (`src/lib/social/linkedin.ts`), with the self-serve `w_member_social` permission plus `openid profile` to learn the member id (`sub`). Videos: `/rest/videos` initializeUpload → PUT each part → finalizeUpload → wait for `AVAILABLE` → `/rest/posts`; images: `/rest/images` → one image as `content.media`, 2–20 as `content.multiImage`. Post text is LinkedIn "little text": reserved characters are escaped and hashtags written as `{hashtag|\#|tag}` (`linkedinCommentary`). Tokens last 60 days and cannot be refreshed by ordinary apps, so the health check warns the day before. Company Pages need LinkedIn's vetted Community Management API and are not offered. Needs `LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET` and migration `0029`.
- **X** is omitted (its posting API is paid); **WhatsApp** goes via Meta cross-posting.

**Where a post went.** Each publish job keeps the post's id and, from migration `0029`, its public address (`post_url`; Instagram's permalink is asked for at publish time, the others are built by `postLink`) and `published_at`. The post page lists every channel with its state, time and link; the Posts list shows `publishSummary` as a badge. When every scheduled channel has published a post, the post is marked published; rescheduling sends a post only to channels that do not have it yet.

**Connection health** (`src/lib/social/health.ts`, every 6 hours from `/api/cron/publish`): YouTube is asked for a fresh token, LinkedIn and Meta who the token belongs to. A sign-in that has ended is recorded, the owner is told once, Channels and the System check say so, and what is stored about it is deleted after 21 days if it is not renewed.

Tokens are stored in Vault (`social_connections`, migration `0020`). A post's platforms become `publish_jobs` on **Schedule to publish**; the publisher workflow (`.github/workflows/publish.yml` → `/api/cron/publish`) drains due jobs via `processPublishQueue`. Platform mapping, captions and the YouTube snippet are pure, tested functions (`src/lib/social/core.ts`).

Setup order for a new database: `0007` → ... → `0014`.

## System check

**System check** (in the menu) looks at the live system stage by stage and says
in plain words what works, what needs attention and what to do: database
updates, the worker password, the app address, storage, the Brand Brain, the
AI models (which answered lately and how fast), the timers and the worker,
voice, videos, slide images, the reserve of ready posts, the posting schedule
and publishing. Six steps show how far a post has travelled: written, voiced,
video built, slides drawn, approved, published.

- **Test an AI model now** sends one small question to the models, best first.
- **Run the start-to-end test** makes one real video post and one real
  carousel from the ready-made library (no AI model needed), through the same
  workers as any other post, and leaves them awaiting approval.
- **Check the voice engines** starts the render workflow with `check_voices`
  set. `scripts/check_voices.py` records a sentence with every engine and
  posts the outcome to `/api/render/engine-report`; the page then shows the
  chosen voices, which engines record, and what the owner's own voice still
  needs (`src/lib/media/voice-report-core.ts`).

The same check is available as data at `/api/cron/system-check` with the
worker password (`?deep=1`, `?selftest=1`, `?post=<id>`, `?rebuild=<id>`,
`?revoice=<id>`, `?refootage=<id>&mode=&context=`). Background routes note when they were last called and by
whom, which is how the check knows the timers are firing.

## When the free picture allowance runs out

Scenes without the owner's media get an AI picture from Cloudflare Workers
AI's free daily allowance. When it is used up every request is refused until
midnight UTC. A video built then would have plain backgrounds, so it is not
built (`src/lib/media/pictures.ts`):

- The worker stops at the first refusal that means "no more today"
  (`isPictureLimit`) and reports `waitForPictures`. `/api/render/complete`
  puts the post back as `voiced` with a note, and tells the owner once.
- `waitingVideos` (`src/lib/media/video-queue.ts`) leaves such a post out of
  the queue until the allowance has renewed, so neither the worker nor the
  timer picks it up before then. After three renewals without pictures the
  video is built anyway, so a problem with the picture account never holds
  videos back for good.
- The owner can press **Build it now without pictures** on the post.
- Every finished video records what each scene shows (`picture` in
  `scene_plan`: `own`, `ai` or `none`). The post and the System check say when
  a scene has no picture.

## Public pages, and a Google project in Testing

Three pages are readable without signing in (`src/app/(public)`): the home
page, the privacy policy at `/policy` (`/privacy` leads there) and the terms
at `/terms`. A signed-out visitor to `/` is shown the home page by the proxy;
everything else still requires a session (`src/lib/public-paths.ts`). Google
reads these pages before an app that connects to YouTube may leave "Testing".
The policy states what the code does (a test checks that the Google
permissions it names are exactly the ones the app asks for): change them
together. The name, operator, contact email and Search Console code come from
**Settings → Public pages** (`src/lib/public-site.ts`).

While the Google project is in Testing, Google ends each sign-in after 7
days and says so when it is made (`refresh_token_expires_in`). The app keeps
that date (`src/lib/social/health.ts`), shows it on the Channels page with a
**Connect again** button, notifies the owner the day before, and a few times a
day asks Google for a fresh token so an ended or withdrawn sign-in is noticed
before a post is due. Disconnecting revokes the token at Google and deletes
it; a sign-in that stayed ended is removed after three weeks.

## Model routing

Each agent's box lists the owner's own order of models and, below it, every
other switched-on model, which is tried automatically after that order
(`src/lib/ai/route-view.ts` mirrors `extendRoute` in the router). A model
switched on later, from any provider, therefore takes part without being
added. A quick agent falls back to strong models when no quick one is
available. Paid models (Claude) are marked, and are skipped while the brand's
monthly AI budget is zero.

## Stock photographs as a stand-in for AI pictures

A scene without the owner's media gets an AI picture; when that cannot be had
(the daily allowance is used up, or it is not set up) the worker looks for a
free stock photograph (`src/lib/media/stock.ts`). The search is by the
scene's topic, with short phrases that were tried against the catalogues.
Sources, in order: Pexels (`PEXELS_API_KEY`), Pixabay (`PIXABAY_API_KEY`),
Openverse (no key; CC0 and public-domain mark only, limited to StockSnap,
fetched through Openverse's own address) and Wikimedia Commons (no key; CC0
and public domain only, limited to the `Images_from_Unsplash` and
`Images_from_Pixabay` collections, at 2560 pixels so that the centre of a
wide photograph stays sharp in the tall frame).

The worker asks the app (`GET /api/render/stock?q=`, worker password): the
Pexels and Pixabay keys stay on Vercel, and every library's answer is kept
in Next's data cache for 24 hours (Pixabay requires it; it also spares the
keyless libraries, which limit anonymous use from shared machines such as
GitHub's). When the app cannot be reached, the worker asks the keyless
libraries itself. Every search logs what each library answered
(`stockReportLine`). A photograph is never used twice in one video, only the
libraries' own picture addresses are downloaded (`isStockUrl`), a download
that is not a picture is refused, and the photographers are kept with the
scene plan and listed on the post. `STOCK_PHOTOS=off` switches it off.

Only when no source gives a picture does a video wait. If a library only
asked to slow down (HTTP 429/503, or a Commons "error" answer), the video is
tried again after 50 minutes, up to six times (`PICTURES_BUSY_NOTE`,
`waitNote`); otherwise it waits for the AI allowance to renew.

## Channel covers

**Brand Brain → Brand Kit → Channel covers** draws a YouTube banner, a Facebook cover, an
X header, a LinkedIn banner, a profile picture, Instagram highlight covers and
the logo for Google's sign-in screen from the Brand Kit. Sizes, safe areas,
colours and words are pure (`src/lib/brand-kit/covers.ts`); the picture is
made with `next/og` from boxes and text (`cover-render.tsx`), so no design
tool or video software is involved. Three designs share one layout; the words
always get enough contrast, and the logo always sits on a dark disc.
`keepCoversInKit` stores the set in the Media library tagged as the kit's own
(so no post is offered them as a scene picture), points the kit's cover at the
YouTube banner, sets its profile picture only when the owner has not chosen
one, and replaces the set kept before.

## Profile texts

The covers page also holds the words each channel asks for
(`src/lib/brand-kit/profiles.ts`): a YouTube description and keywords, an
Instagram bio, a Facebook bio and description, an X bio, a LinkedIn headline
and "about", and a one-line bio. `templateProfiles` assembles them from the
Brand Kit with no AI and fits each to its limit by dropping whole lines,
sentences, then words. `draftProfiles` asks the brand's writer instead;
`settleProfiles` keeps a drafted field only if it is present, near its limit
and `unfoundedIn` finds nothing the kit did not supply: an email or web
address, another platform, how often the brand posts, numbers of followers,
awards, years. A refused field is filled from the assembled set and the
reason is reported. A profile is the one text that stays public for months,
so the check prefers a plain true line to a lively invented one.

## Proving the fall-over

**AI Gateway → Test every model now** asks every switched-on model one word
(`src/lib/ai/probe.ts`) and reports which answered. Each result is recorded
like any call, so the router, which ranks models by recent health, puts the
working ones first. The same test runs by itself twice a day from the worker
route. Paid models are left out unless the brand has a budget.

## Captions

Video captions are a few large, bold words at a time. Each word appears when
it is spoken, and the word being said is in the brand's accent colour. Two
rules hold for every video (`src/lib/media/captions.ts`):

1. **Readable on any picture.** A thick dark outline and a shadow on the
   words, and a dark band over the lower part of the frame that is strong
   enough for white words on a white picture. Every group stays on one line.
2. **In time with the voice.** The built-in voice records scene by scene, so
   each scene's length is exact. Inside a scene, every comma and full stop is
   matched to the pause measured in the recording, and the words between
   pauses share the time by how long each takes to say.

Scene pictures are requested as a plain description of people, places and
objects (`src/lib/media/image-gen.ts`). The caption's own words are never sent
to the picture model, which would paint them into the image.

## The built-in voice

When no online voice answers (Azure is optional), the post is handed to the
render worker, which records it with Kokoro, an open-source engine: free, with
no account. The worker asks `/api/render/voice-waiting` first and installs the
engine only when a voiceover is waiting; its packages and model are cached.
Microsoft's free read-aloud service, used before, no longer accepts outside
callers.

The owner chooses the voice in **Settings → Voice**, one for English and one
for Hindi, from the list in `src/lib/media/builtin-voices.ts`; each has a
sample in `public/music/voices`. A voice is a Kokoro voice name or a blend
written as `name:share+name:share`. The engine has no voice trained on Indian
English: the "Indian" options are its Hindi speakers reading English with
British pronunciation. If the chosen voice cannot be recorded, the engine's
standard voice is used, then Piper when it is installed.

## Editing the owner's footage

**Media library → Make a short from this video** asks how the footage should
be edited and what it is about, creates a post, attaches the footage to it
(`content_assets.role = 'footage'`), records the wish and the note against
the post (`footage.brief` in the audit log) and hands it to the worker
(`src/lib/media/footage-queue.ts`). The worker (`runFootageJob`) picks one of
three editors (`chooseEdit` in `src/lib/media/footage-narration.ts`):

1. **The owner's voice is kept.** The recording is listened to with
   faster-whisper (`scripts/transcribe.py`), which gives every word and its
   time. The words are grouped into sentences and what is plainly not meant
   to be kept is marked: talk about the recording, a sentence abandoned
   before "let me start again", a sentence broken off, a sentence then said
   again (`src/lib/media/footage.ts`). `/api/render/footage-plan` asks the
   brand's writer which sentences to keep; the answer is checked (real
   sentences, spoken order, within the longest a short may be) and falls back
   to the rules when no model answers. The kept pieces are cut with a little
   room around the words, joined, captioned from the real word times, and
   finished with the watermark and music.
2. **The footage is narrated** (nobody speaks, or the owner chose it). The
   changes of shot are found and the steady middle of each is saved as a
   clip, with a frame from it. `/api/render/footage-narrate` has a model that
   can see describe each frame, then asks the brand's writer for one line per
   clip from the descriptions and the owner's note. The reply is checked
   (real clips, each once, clean lines sized to their clips, within the
   longest a short may be). The chosen voice records the lines one by one, so
   each length is known; each clip is cut, slowed a little or held to last as
   long as its line (`narratedClipArgs`), and captions follow the voice. The
   original sound is not used. When the owner has edited a narrated post's
   script (one paragraph per clip), their words are used as they are.
3. **A montage**: the clips joined to music with no words. Chosen by the
   owner, or used when a narration cannot be written or recorded: nothing is
   invented, and the post's summary says why.

Clips are added to the library with descriptions, so posts can use them.
`/api/render/footage-complete` records the video and puts the post in front
of the owner for approval, with its script and a summary of what was done.

## The owner as presenter

**Settings → Presenter** lets videos show the brand's owner, lip-synced to the
script in their cloned voice: full screen for the hook (3 to 5 seconds of a
short video; 1 to 2 minutes of a long one, ending at a scene or chapter
break), then in a circle with a ring in the brand's accent colour in a lower
corner to the end. In short videos the circle sits between the boards (drawn
a little higher and smaller) and the captions; in long videos it sits in the
lower corner of the 16:9 frame, clear of the boards. It is off until the
owner switches it on, confirms the clips and recording are theirs, chooses a
voice recording and adds at least one look (a clip of them in one outfit).

- **Which videos:** every English video, short and long (the default); short
  videos only; or only posts switched on one by one. Each post can also follow
  Settings, or be switched on or off on its own (`content_items.presenter`,
  migration `0039`). A long video's Instagram teaser is cut from its opening,
  so it shows the owner too. Carousels and Hindi or Hinglish posts keep the
  usual pictures.
- **Cloned voice:** in every English video (the default), or only in videos
  that show the owner. If cloning fails, the brand's narrator reads it.
- **Looks:** up to 12; videos take the one used longest ago. A look is
  prepared once (`presenter.py prepare`, about an hour and a quarter): the
  9:16 look, a 16:9 close-up for long videos and a cut-out of the owner for
  covers.
- **Covers:** about half the covers of presenter videos (a stable choice per
  post), every one, or none show the owner cut out with a white outline,
  beside the words on a thumbnail and below them on a vertical cover
  (`src/lib/media/cover.ts`).

The rules are in `src/lib/media/presenter-core.ts`. The work runs on GitHub
Actions, on the CPU, with open models fetched at fixed versions by
`scripts/presenter/setup.sh`: MuseTalk (lip-sync, MIT), Real-ESRGAN
(sharpening, BSD), Chatterbox (voice cloning, MIT) and MediaPipe (cut-out,
Apache-2.0).

- The render worker (`render.yml`) records the cloned voice.
- Lip-sync takes about 3 seconds a frame, so it is split into parts of at
  most 900 frames (`presenter_lipsync`, `presenter_lipsync_parts`, migration
  `0040`). The presenter workflow (`presenter.yml`) runs up to six jobs side
  by side; each takes the next part or look from the app
  (`/api/render/presenter-claim`), makes it with `scripts/presenter-worker.ts`
  and reports it (`presenter-part-complete`, `presenter-complete`). A short
  video takes about an hour and a quarter of computer time, a long one ten hours
  or more, spread over the jobs.
- When every part is done, the render worker joins them and FFmpeg lays them
  on (`src/lib/media/ffmpeg.ts`). If the lip-sync fails, the video is made
  without the presenter and the owner is told.
- The app starts the workflow when work is queued; the hourly dispatcher
  starts it again if work waits and no run is going (at most every 3 hours).

The owner's clips and recordings stay in the brand's own storage; the
workers download them into temporary folders and remove them after each job.
They are never kept in GitHub's caches, artifacts or logs.

## Voice engines

Four engines run on the worker, each installed only when needed. The worker
asks `/api/render/voice-waiting` what the waiting work needs (voiceovers, and
footage that may be narrated).

- **Kokoro** (`scripts/kokoro_tts.py`): the default, English and Hindi.
- **Pocket TTS** (`scripts/pocket_voice.py`): nine more English voices, and
  the owner's own voice copied from a recording (needs the `HF_TOKEN` secret;
  see the setup checklist).
- **Indus Pocket TTS** (`scripts/indus_voice.py`): one female Hindi and
  Hinglish voice, on the Pocket TTS package with its own model files. The
  script fetches one fixed revision and checks every file against a checksum
  before use; the text normaliser that comes with the model is only imported
  when it is exactly the reviewed version. Weights CC-BY-4.0 (Indus Labs,
  derived from Kyutai's Pocket TTS).
- **Piper** (`python -m piper`): a safety net when Kokoro cannot record.

Order for a post: the chosen voice, then Kokoro's standard voice for the
language, then Piper. **System check → Check the voice engines** installs
every engine and reports whether each can record.

### Hindi: matching the words to the voice

In Hindi a speaker's own verbs differ for a man and a woman ("दिखाऊँगा" /
"दिखाऊँगी"). Every voice has a gender (`src/lib/media/builtin-voices.ts`); the
writer is told whose voice will read a Hindi post, each draft is matched to
it, and the script is matched again when the worker claims the voiceover
(`src/lib/media/hindi-gender.ts`). Only first-person forms are touched ("I
will", "I am ...-ing", "I do"); what is said about anyone else is left as
written. The sample recordings follow the same rule.

## Menu

- **Posts** (`/content`): every post on one calendar, and approval. The old
  Schedule page was a second calendar of the same posts; `/schedule` now
  lands here.
- **Campaigns**: themes for runs of posts. The AI suggests them monthly (or on
  request); accepting one plans its posts and starts writing them.
- **Channels** (`/publish`): connect YouTube, Facebook and Instagram, with the
  one-time setup steps shown where keys are missing.
- **Guide** (`/guide`, below Settings): how the whole system works, in the app
  itself: the flow of a post, each menu, planning, footage editing, voices,
  pictures, checking, and what to do when something looks stuck. It describes
  behaviour; the live state is on the System check page.

Posts planned from the idea library (Posts → Fill this month from your idea
library) are queued for writing at once, like campaign posts.

## When a model does not answer

- Every request is given generous room: models that think before answering
  count the thinking against the answer limit.
- Recent calls decide the order. Models that answered last time go first,
  then ones not tried lately, and last the ones that just failed or kept the
  work waiting until the time ran out.
- A pinned list that names one provider is followed by the other providers'
  models. A provider that fails twice running in a task, times out once, or
  says it is over its limit is put behind the others.
- A reviewer should be a different model family from the writer. When none of
  those answers, the same family reviews as a last resort and the review says so.
- The critic, the fact checker and the brand editor are asked at the same time.
- One task has a time limit across all its attempts.

## Model routing

By default each agent runs on its tier (strong or fast), picking the highest-priority available model across the owner's providers and falling back on failure. The owner can override this per agent (AI Gateway → Agent team → an agent → **Model routing**): pin an explicit, ordered list of up to ten models drawn from any provider — the first (★) is the default, and the rest are tried in turn when a model fails or has used up its free quota. Routing is a pure, tested function (`planAgentRoute` in `src/lib/ai/router.ts`) that applies the same provider-availability, quota, review-family-exclusion and budget rules as automatic routing. Routes are stored per brand in `agent_routes` (`supabase/migrations/0018`); clearing the list returns the agent to automatic tier routing.

`supabase/migrations/0019` is an optional one-time seed: it pre-fills every agent's routing with the owner's enabled strong models, in the router's own order, so no agent starts empty. It only fills agents that have no route yet, so hand-tuned routes are preserved, and it is safe to re-run after enabling more models.

Setup order for a new database: `0007` → ... → `0018`, then optionally `0019` once providers, models and keys are in place.

## Quality that does not depend on the model

The system is built so a small free model — or no model at all — still produces good output. Quality is moved out of the model and into deterministic parts, all seeded and ready to use with nothing supplied by the owner:

- **Deterministic linter** (`src/lib/content/lint.ts`): a rule-based check with no AI. It flags a missing/overlong hook, off-target length, clichés and AI-tell phrases, placeholder text, a missing call to action, weak hashtags, unsourced statistics, emoji overload and language mismatch; auto-fixes mechanical issues; and appears in the review list as "Automatic quality checks". A mechanically broken draft goes straight back for revision without spending reviewer calls.
- **Seeded structures, hooks and examples** (`src/lib/content/templates.ts`): 12 hook formulas, a beat structure per format, and full example posts in English and Hindi are fed into every brief until the brand has approved posts of its own.
- **JSON auto-repair and pick-best** (`src/lib/content/produce.ts`): a malformed reply gets one repair request instead of failing; a second writer candidate is requested only when the first has lint issues; and when attempts run out the best reviewed draft is returned.
- **No-AI stand-in** (`src/lib/content/library.ts`, `library-more.ts`, `fallback.ts`, `standin.ts`): a built-in library of 38 complete evergreen posts (English and Hindi; short videos, carousels, text and image). After three tries with no AI, a slot within two days is filled with an unused library post (or, for carousels, a linked reading list from the brand's research) for the owner to approve; the planned topic returns to Ideas. Also available on demand via **Use an evergreen post (no AI)**.
- **Feedback loop** (`src/lib/content/lessons.ts`): the brand's best approved posts become the style references, and recurring review problems plus the owner's rejection reasons are carried into every new brief.

All of this is visible to the owner and editable by them, not only in code.

- **Brand Brain → Writing playbook** (`/brain/playbook`) shows the hook formulas, the structure and target length for each format, every example post in full, every quality rule with its severity (exported from the linter as `LINT_RULES`; a test keeps it identical to the rules the linter can raise), and the lessons learned from the brand's own history.
- **Brand Brain → Evergreen bank** lists all the ready-made posts in full, filterable by language, format and topic, each with **Use this post now**, which creates it in Content awaiting approval (labelled *Evergreen post · no AI*).
- **Editing** (`playbook_items`, migration `0024`; `src/lib/content/playbook.ts`, `src/app/playbook-actions.ts`): the owner can edit any hook formula, structure or post, switch one off, restore the built-in version, or add their own. The built-ins stay in code and are never changed; a brand's changes are rows layered on top (a row with a built-in's key replaces it, `enabled = false` switches it off, a new key adds an item, deleting the row restores the built-in). A row that cannot be read is ignored, so a bad row can never remove built-in content. `buildPlaybook` produces what the writer (`Brief.playbook`) and the stand-in picker are given, so an edit applies to the next draft. A post is saved only if it has no must-fix linter problem, because it is used as a style reference and can be scheduled as it stands. The quality rules themselves are not editable: they are the floor.

**How a post without AI becomes a video.** The library holds words, not media. Voice and video need no language model: the script is narrated (`spokenScript` drops a carousel's `---` slide separators), split into scenes (sentences end at `. ! ?` and the Hindi full stop `।`; decimals and list numbers are not split), and rendered. For visuals, `matchMedia` (`src/lib/content/media-match.ts`) attaches the owner's own images and clips whose tags, titles or descriptions match the post's words — never the logo or watermark, and nothing that matches nothing. Scenes without media use a generated image when Cloudflare credentials are set, otherwise a branded caption card. A test renders the scene plan of every library post. Carousel and image posts also get slide images (below).

Every seeded example and library post is required by a test to pass the linter with zero issues, so the seed content is held to the same bar as generated content. Voice and video are deterministic (neural TTS + FFmpeg), so production quality never depends on the language model.

### Evergreen bank and "how it was written"

- **Evergreen bank** (`/brain/evergreen`, migration `0022`): while AI is working, the system keeps writing timeless posts for each approved pillar, puts them through the normal write → automatic checks → independent review loop, and saves only those that pass (`src/lib/content/evergreen.ts`, `evergreen-run.ts`). It holds a reserve of 4 short videos and 1 carousel per pillar in the brand's primary language, topped up twice a week by `.github/workflows/evergreen.yml` → `/api/cron/evergreen` (at most two posts per brand per run), or on demand with **Write one more now**. A stand-in is taken from this bank first — it is in the brand's own voice — and only then from the built-in library.
- **Written-by label** (`content_items.written_by`, migration `0022`): every post records and shows how its words were produced — *Written by AI*, *Evergreen post · no AI*, *Reading list · no AI*, or *Written by you* — on the post page and in the content list.

## The app's addresses

The app answers at a main address (the owner's own domain,
`app_settings.app_url`) and a backup (the Vercel address: `APP_BASE_URL`, or
the one saved in Settings). Nothing in the code names either. Pages and every
sign-in take the address from the request, so both work side by side once
both return addresses are registered with each outside service;
`outsideSettings` (`src/lib/app-addresses.ts`) lists them all and Settings
shows them with live checks. Machines use the backup first: the workers'
`APP_URL` secret and the database timer keep the Vercel address, and the app's
calls to itself (`kickApp`) try the backup, then the main address. No domain
redirects to the other, so the Vercel address keeps working if the own
domain's DNS fails.
