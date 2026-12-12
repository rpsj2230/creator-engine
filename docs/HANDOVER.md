# Handover: the Social Media app (repository `creator-engine`)

Last updated: 12 December 2026. Written for a new Claude Code session, in any
Claude account, that continues work for the owner. Read all of it before
changing anything. Update it at the end of any session that changes the state
described here (section 3 and 4 above all).

## 0. Start here

1. **This repository is public.** Never commit keys, tokens, passwords, email
   addresses, personal details or the titles of unpublished posts. GitHub
   Actions logs are public too: scripts print a post's id (first 8
   characters), never its title.
2. Read `AGENTS.md`: this is Next.js 16, which differs from older versions.
   Read the guide in `node_modules/next/dist/docs/` before writing app code.
3. Install and check: `npm ci`, then `npm test` (159 test files, 1,675 tests,
   all passing at handover), `npm run typecheck`, `npm run lint` (6 errors
   and 5 warnings at handover, all older than this note and left alone on
   purpose; do not "fix" them unasked).
4. Secrets are not in this repository. When a command needs one (for example
   `CRON_SECRET` to call the app's `/api/cron/*` routes), ask the owner; it is
   in Vercel → project → Settings → Environment Variables. Use it only inside
   the command; never write it to a file, a commit or a log.
5. Database: use a Supabase connector if the session has one. Otherwise write
   the SQL, ask the owner to run it in Supabase → SQL Editor, and ask for the
   result.
6. GitHub: `gh` works for this repository (runs, logs, workflow dispatch).
   Repository secrets are added by the owner, not by Claude.
7. More detail: `SETUP_CHECKLIST.md` (the owner's setup), `docs/BACKUP.md`,
   `docs/clients/` (client deployments). The owner emptied `README.md` on
   GitHub on 9 December (commit `6bc60e8`) on purpose, as the repository is
   public for good; leave it empty unless they ask.
   The architecture notes it held can still be read with
   `git show cb9d81a:README.md`.

## 1. What the app is

A Next.js app (named "Social Media" in its interface; "Creator Engine" in
older text) that runs the owner's YouTube, Facebook and Instagram brand,
**The NRI Techie** (LinkedIn is supported but optional). It:

- keeps a Brand Brain (approved constitution, pillars, personal facts);
- plans posts (14-day rolling plan, campaigns, reserve shelf, evergreen bank);
- writes them with AI agents (writer, critic, fact-checker, brand editor;
  85/100 or more to be approved), or with ChatGPT batches the owner pastes in;
- voices them, renders videos with FFmpeg on GitHub Actions (`render.yml`),
  makes covers, slides and Instagram Story parts;
- publishes on schedule and learns from results.

The owner approves everything. The database itself refuses approval below 85
and when the words change after approval (migrations `0005`, `0034`).

Posting times are in the brand's time zone, **India (IST, Asia/Kolkata)**.
The owner reads times in IST; Singapore time is sometimes useful too.

## 2. Where things run

| Part | What | Notes |
|---|---|---|
| Vercel (Hobby plan) | The app, project `creator-engine`, region Mumbai `bom1` | Hobby allows about 4 hours of Active CPU a month for all the owner's projects together. Exceeding it pauses the app for the rest of the month. The app's CPU guard (section 6) slows and then stops background work from 70% and 80%, so the pages stay up. |
| Supabase (Mumbai) | Postgres with row-level security, Auth, Vault (all keys and tokens), `pg_cron` and `pg_net` timers | Migrations in `supabase/migrations`, applied in order by the owner (SQL Editor). Latest: `0040` (the presenter's lip-sync parts) and `0039` (the presenter's per-post choice), both run by the owner on 9 December. |
| GitHub Actions | `render.yml` (videos), `presenter.yml` (the owner as presenter: looks and lip-sync, up to 14 jobs side by side), `worker.yml`, `local-writer.yml`, `evergreen.yml`, `publish.yml`, `publish-direct.yml` (publishing without Vercel), `db-backup.yml` / `db-restore.yml`, `template-sync.yml` and `push-to-client.yml` (client copies), `vercel-usage.yml` (tells the CPU guard Vercel's figure, or shows where it stands) | Free while the repository is public. |
| Backblaze B2 (two accounts) | Finished videos, covers, voiceovers | 1 GB of free downloads a day per account. Each finished video has a copy in both; publishing reads from whichever has allowance left; the extra copy is deleted once the post is out everywhere. |
| TeraBox (unofficial API) | Archive of published videos older than 7 days | Moves only at night, 1 to 5 am brand time. Runs inside the app, so not while Vercel is paused. |
| YouTube, Meta (Facebook + Instagram), LinkedIn | Publishing and results | Sign-ins stored in Supabase Vault. |

The app has two addresses: the owner's own domain (main) and the Vercel
address (backup). Machines use the Vercel address first. See
`src/lib/app-addresses.ts` (and "The app's addresses" in the old README,
above). Sign-ins (OAuth) always
start from a registered address (`signInOrigin`), never a preview address.

## 3. State on 9 December 2026

- **Vercel is paused** because the Hobby Active CPU allowance ran out in
  early December (4 h 9 min of 4 h). It unpauses on about **31 December 2026,
  15:30 Singapore time (13:00 IST)**. While paused, the app's pages, in-app
  buttons, AI writing, the app's own background work and the TeraBox archive
  do not run. The last deployment that was built is `957a230`. Everything on
  `main` after it, including the CPU savings, is **not deployed yet**.
- **CPU guard, built on 7 December, not deployed yet** (section 6). It keeps
  the app inside Vercel's allowance: background work slows from 70% and stops
  from 80%, so the pages stay up and posts still go out. Migration `0038` was
  run on 7 December, and `vercel-usage` recorded Vercel's figure (4 h 9 min)
  and the reset (31 December, 1:00 pm IST). Until then the guard shows "pages
  only", which changes nothing while Vercel is paused; the new month starts
  at "normal".
- **Publishing still works without Vercel.** The GitHub workflow
  `publish-from-github` (`.github/workflows/publish-direct.yml`, repository
  variable `PUBLISH_FROM_GITHUB` = `on`) publishes with the app's own code.
  The Supabase timer from migration `0037` starts it the moment a post is due.
  Checked on 3 and 4 December: posts went out on all three channels.
- **Everything approved is scheduled through 31 December.** This was done on
  3 December at the owner's request, each post on its own day.
- **AI Decoded: From Zero to Agents** (long-video course, 30 episodes plus a
  trailer; source in `src/lib/content/course-ai-decoded.ts`, series rules in
  `series.ts` and `long-videos.ts`). The trailer went out on 3 December. After
  that, one episode every other day, from episode 1 on 13 December to
  episode 30 on 9 February 2027, all in one campaign. Scheduled so far (IST):

  | Episode | Date | Time (IST) |
  |---|---|---|
  | 1 | 13 Dec | 11:00 pm |
  | 2 | 15 Dec | 8:30 am |
  | 3 | 17 Dec | 11:30 am |
  | 4 | 19 Dec | 11:00 pm |
  | 5 | 21 Dec | 8:30 am |
  | 6 | 23 Dec | 8:30 am |
  | 8 | 27 Dec | 11:00 pm |
  | 9 | 29 Dec | 1:00 pm |
  | 10 | 31 Dec | 8:30 am |

  Episode 7 (25 Dec) was not in that scheduling run's output: check its state
  (approved? video ready?) and tell the owner. Episodes 11 to 30 still need
  the owner's approval and scheduling for January and February.
- **Instagram, 4 December:** the 8:00 pm Reel failed once on Instagram's side
  ("processing ERROR"; the video, cover and address were all checked and
  fine). It was sent again at the owner's request and went out. Since then
  such failures are retried once automatically after 15 minutes.
- No database connector was connected in the last session: the owner ran all
  SQL by hand.
- **The owner as presenter, version 2, built on 9 December, not deployed
  yet** (section 10). Short and long videos can show the owner (full screen
  for the hook, then in a circle) speaking in their cloned voice, and about
  half the covers show them cut out beside the words. It is off until the
  owner sets it up. Migrations `0039` and `0040` were run on 9 December.
  The owner sent two voice recordings on 9 December; they are not in the
  repository (it is public). Because the app is paused, the owner was given
  `supabase/one-off/presenter-from-storage.sql` on 9 December: they upload
  the recording and clips in Supabase → Storage and run it, which saves the
  presenter in the database straight away (section 10). **Done on 9
  December:** the owner's folder holds 2 voice recordings, 7 clips and 7
  photos; the presenter is on with the defaults, the voice is the larger
  recording ("Voice 2"), and 7 looks wait to be prepared (all at once, up
  to 14 jobs side by side, about 1.5 hours in all, once the app is live). Three other files (a test
  video made in the session, a clip run through a third-party remover, and
  an unnamed clip) were left out on purpose; do not add them as looks
  without asking the owner; the owner deleted the loose copies at the
  bucket's top level. The owner also has a private record of the
  presenter (settings, samples), sent in the session, not in the
  repository.
- **The owner's decision on videos already made (9 December):** they stay
  as they are, with the narrator's voice and their usual cover. The
  presenter is only for videos made from now on. Do not regenerate the
  voiceover of, or remake, any video made before the presenter (the
  December posts, AI Decoded episodes 1 to 10) unless the owner asks. A
  remake keeps the narrator anyway (its voiceover is kept), and since 9
  December its cover does not change either: the owner is shown on a cover
  only when the video is in their cloned voice (`coverShowsOwner`).
- **Faster presenter videos (10 December, at the owner's request; not
  deployed yet).** The owner wants their own face, voice, motion and
  lip-sync kept in every option. Built: option 1, up to 14 jobs side by
  side with parts sized to share each video, and the public model files
  kept in GitHub's cache; option 2, a faster engine for the same lip-sync
  model (OpenVINO), used only when its first batch matches PyTorch's
  (section 10). Then, the same day and agreed by the owner: free graphics
  cards first, with GitHub's own workers as the fallback ("Graphics cards"
  in section 10; needs migration `0041` and the app live). Agreed order
  Modal, Kaggle, Colab; after the tests the same day, Colab comes before
  Kaggle (Colab starts at once, Kaggle's queue held each run about 30
  minutes); for more than about an hour of card work, Colab and Kaggle run
  side by side (asked for by the owner the same day). The owner accepted
  that the look and the voiceover are sent to
  these three for the lip-sync (deleted after each job), and the risk under
  Kaggle's terms. Secrets on 10 December: the owner added `KAGGLE_USERNAME`
  and `KAGGLE_API_TOKEN` (Kaggle's new single token) and
  `COLAB_CREDENTIALS` (from a separate Google account); both tests passed
  the same day (section 10). Modal (`MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET`) asks for a
  payment card on file, which the owner does not want to add, so it is
  likely to stay unused; with a card, its spend limit should be set to $0.
- **Cover styles (11 December, at the owner's request; not deployed
  yet).** Covers that show the owner no longer look the same each time:
  ten styles (samples approved by the owner on 11 December), taken in turn,
  one style through a whole campaign (the owner's choice on the campaign
  page, otherwise the campaign's first cover's), 80% of covers show the
  owner and 20% keep the usual cover (the owner's choice), more styles can
  be added in Settings → Presenter, and the owner's photos are used as well
  as the looks (section 10, "Covers"). No migration needed.
- **Account names per channel (12 December, at the owner's request; in
  effect for publishing at once, as GitHub publishes with `main`).** The
  owner's accounts: Instagram **@the_nri_techie**; YouTube
  **@TheNRITechie** (channel "The NRI Techie", checked on 12 December; the
  handle ignores case, so "@thenritechie" also reached it); Facebook, the
  Page's name. Captions had said "@thenritechie" on every channel: the Brand
  Kit's handle and sign-off ("Follow @thenritechie for practical AI tips and
  honest notes on life abroad."), copied by the writers from the Brand
  Brain. Now, at publishing, every mention of the brand's own account in the
  words and the sign-off is put in each channel's form (section 5, "Account
  names"). Already published posts were not changed. The owner was given SQL
  on 12 December (not in the repository) that sets the Brand Kit's handle
  and Instagram profile to @the_nri_techie, the YouTube profile to
  @TheNRITechie, the sign-off and the two Brand Brain notes made from them
  (tags `seed:identity`, `seed:signoff`) to @the_nri_techie; captions of
  posts are never edited for this (that would send them back for approval).

## 4. Open items

### Before 31 December
- The unwritten deep dive dated 9 December is **dropped** at the owner's
  request (9 December). They ran SQL, not in the repository, that rejects
  and closes it and stops its writing job. If it still shows on the
  calendar after the unpause, reject and close it in the app (Posts →
  Rejected).
- **Optional, for the owner:**
  - Turn on the nightly encrypted database backup: add the `SUPABASE_DB_URL`
    and `BACKUP_PASSPHRASE` repository secrets, then run `database-backup`.
    See `docs/BACKUP.md`; the app's To-do page has the steps.
  - Point the own domain's DNS at Vercel: a CNAME to `cname.vercel-dns.com`,
    or an A record to `76.76.21.21`.
  - Run the updated `supabase/one-off/presenter-from-storage.sql` again
    (11 December version), so the 7 photos in the presenter folder become
    cover photos and covers show the owner on 80%. It must run before the
    unpause: within a few hours of it, the files move to Backblaze and the
    file no longer finds them (they can still be added in Settings →
    Presenter → Photos). It keeps everything already saved.

### On 31 December 2026, after the unpause (about 15:30 Singapore, 13:00 IST)
The previous session scheduled a reminder for this in the old Claude account.
If it did not run, do these steps:
1. Check that the Vercel project `creator-engine` is live (not paused).
2. Deploy the latest `main`: Vercel → Deployments → Redeploy, or push an empty
   commit. Confirm the deployment is Ready and built from the newest `main`
   commit. It must include `971f9b9` (the CPU savings), the CPU guard commit
   and everything after them.
3. Check that migration `0036` (the lighter database timer) has been run:
   ```sql
   select jobname, schedule from cron.job order by jobname;
   ```
   Expected: `creator-engine-worker` `*/10 * * * *`,
   `creator-engine-publish` `3-59/10 * * * *`,
   `creator-engine-dispatch` `6 * * * *`,
   `creator-engine-github-publisher` `*/5 * * * *`.
   The worker and publish jobs' commands should include a `where exists`
   check. If not, ask the owner to run
   `supabase/migrations/0036_lighter_timer.sql`.
4. Check the CPU guard: run `vercel-usage` with nothing typed. It should show
   the new month (from the reset to the next one, about 31 January 13:00 IST)
   and stage "normal". If migration `0038` is missing, it says so: ask the
   owner to run it. If Vercel reset at a different time than 13:00 IST, run it
   again with `cycle_ends` set to the next reset, for example
   `2027-01-31 13:00`, and `used` set to Vercel's figure.
5. Check the presenter (section 10). Ask the owner to run:
   ```sql
   select b.name, k.identity -> 'presenter' -> 'enabled' as enabled,
          jsonb_array_length(coalesce(k.identity -> 'presenter' -> 'looks', '[]'))
            as looks
   from public.brand_kits k join public.brands b on b.id = k.brand_id;
   ```
   If it is on with looks, they were saved with
   `supabase/one-off/presenter-from-storage.sql`: check in Settings →
   Presenter that the looks move from "waiting" to "ready" (about an hour
   and a quarter each, side by side, one job per look; the hourly dispatcher
   starts the presenter workflow), and the photos too (a minute or two
   each, taken before the looks).
   If not, ask the owner to set it up, either with that file or in Settings
   → Presenter: upload their voice recording (they sent two on 9 December;
   20 to 30 seconds of clear speech) and clips without any third party's
   watermark in the Media library, tick the confirmation, add each clip as a
   look, and switch it on. For long videos, a landscape clip (or a vertical
   one filmed from further away) gives the best 16:9 close-up. Videos made
   before it was on keep the narrator and their cover: the owner decided on
   9 December not to remake them (section 3). Within a
   few hours of the unpause, the worker's upkeep (`inbox` in its reply)
   moves the files from the Supabase folder to Backblaze and empties it;
   files the SQL file did not add stay there (tell the owner).
   Then ask the owner to run `supabase/migrations/0041_presenter_gpu.sql`
   (the graphics cards' runs and the parts' leases). Without it the
   presenter workflow's graphics-card step does nothing and GitHub's
   workers make every part, as before.
6. Remind the owner to:
   - keep `PUBLISH_FROM_GITHUB` on. Both publishing paths can run side by
     side without posting twice, and uploading from GitHub saves Vercel CPU;
   - finish the backup secrets and the DNS above, if not done;
   - approve AI Decoded episodes 11 to 30.
7. Watch Vercel usage through January (Usage → Fluid Active CPU). Compare it
   with the guard's own figure (`vercel-usage`, nothing typed); if Vercel
   shows more, run `vercel-usage` with `used` so the guard takes the higher
   figure. Upgrading Vercel is the owner's decision, not Claude's.

### Work left open by earlier sessions
The state of these is uncertain. Read `git log`, check the code, and ask the
owner whether each is still wanted before continuing.
- **Cover words:** an AI-written cover line of 6 words or fewer, a smarter
  fallback, owner editing, and re-rendering covers that were cut off.
- **Local writer:** an open model on the GitHub worker writes post batches
  with no key and no limit (`local-writer.yml`).
- **Whiteboard pointers:** one at a time, at a readable speed, written as the
  voice says them; then re-render the current videos.
- **TeraBox archive:** connected, moves nightly. Watch its first runs once
  Vercel is back (System check, Needs me).
- Possibly move the 11:00 pm slots of long videos to an earlier time (ask
  the owner).

## 5. How publishing works

- **Flow:** approve the words → the video or slides are made → Ready to
  schedule → Schedule. Scheduling writes one `publish_jobs` row per channel.
  A row goes `queued` → `publishing` → `published` | `failed` | `canceled`.
  A job is claimed (`queued` → `publishing`) before anything is sent, so two
  runs never send the same post twice. Rescheduling sends only the channels
  that have not yet published the post (`src/lib/social/queue-publishing.ts`).
- **App path (Vercel):** Supabase `pg_cron` calls the app's
  `/api/cron/worker`, `/publish` and `/dispatch` routes through
  `private.call_app`, with the app address and `CRON_SECRET` held in Vault,
  only when something is due (migration `0036`) and as the CPU guard allows
  (migration `0038`, section 6). The app then runs each piece
  of upkeep at its own interval (`src/lib/upkeep-core.ts`).
- **GitHub path (works while Vercel is down):** the Supabase job
  `creator-engine-github-publisher` (migration `0037`) starts
  `publish-direct.yml` through GitHub's API whenever a post is due or Story
  parts are waiting. It uses a fine-grained token stored in Vault, set with
  `private.set_github_publisher(repo, token)`. The workflow's own 10-minute
  schedule is only a backup, because GitHub's schedules can run hours late.
  The script `scripts/publish-direct.ts`:
  - moves posts more than 2 hours overdue to the next free posting times;
  - separates two posts set for the same minute;
  - publishes in up to 5 rounds of 3;
  - logs any failure with its channel, the post id's first 8 characters and
    the reason.
- **Manual runs** (Actions → publish-from-github → Run workflow):

  | Input | Does |
  |---|---|
  | `retry_post` (a post's full id) | Sends the post now to the channels that have not published it. **Publishes publicly: only at the owner's request.** |
  | `schedule_approved_until` (YYYY-MM-DD) | Schedules every approved, unscheduled post dated from today up to that day, each on its own day. **Only at the owner's request.** |
  | `report_failures_days` (a number) | Lists the channels that failed in the last N days, with reasons. Publishes nothing. |
  | `check_post` (up to 3 full ids, comma-separated) | Checks each post's video and cover files against Instagram's requirements, as Instagram fetches them, and counts its Instagram collaborators. Publishes nothing. |

- **Instagram:**
  - Each Reel is also shared to the Story: the whole video if it is 60
    seconds or less; otherwise in parts, cut at scene boundaries and posted
    in order by a later run; if there are no parts, the cover.
  - Collaborators are chosen per pillar. If Instagram refuses them when the
    container is created, the post goes out with them mentioned in the
    caption instead.
  - A processing error, expiry or time-out gets one automatic retry 15
    minutes later (`src/lib/social/publish-retry-core.ts`). An unprocessed
    container is never published, so this cannot post twice.
  - Errors now include Instagram's own reason (its `status` field).
- **Account names** (`src/lib/social/handles-core.ts`, pure, tested;
  `handles.ts`): one caption is written for all channels, so at publishing
  each mention of the brand's own account (any spelling of the Brand Kit's
  handle, its profiles, the connected account and the brand's name, e.g.
  "@thenritechie", "@the_nri_techie", "@TheNRITechie") becomes the
  channel's own: on Instagram the username Instagram gives for the
  connected account, on YouTube the channel's handle from YouTube (in the
  Brand Kit profile's capitals when it is the same), on Facebook the Page's
  name and on LinkedIn the brand's name (neither links a typed @handle).
  Without an answer from Instagram or YouTube, the Brand Kit profile for
  that channel is used, else the words are left as written. Other accounts,
  email addresses and hashtags are not touched. If the channel names a
  different account from the Brand Kit profile, the post page says so. The
  sign-off is not added when the caption already has a line opening with
  its first four words (`hasSignOff`).
- **Long videos:** the full 16:9 video goes to YouTube. A vertical teaser
  goes to Instagram and Facebook, pointing to the YouTube video.

## 6. Limits that shaped the design

- **Vercel Active CPU** is the scarcest resource:
  - the timer wakes the app only when work is due;
  - each piece of upkeep runs at its own interval;
  - the worker chains at most 3 runs;
  - link prefetching is off (`src/components/app-link.tsx`; use it instead
    of `next/link`);
  - auto-refresh slows down and then stops (`src/lib/refresh-core.ts`).
  - Group commits into few pushes.
- **The CPU guard** (migration `0038`, `src/lib/cpu-guard-core.ts`). Vercel
  Hobby has no cap of its own: at 100% it pauses the whole project, pages
  included, and Vercel offers Hobby no figure the app can read. So the app
  counts its own CPU (each instance sends `process.cpuUsage()` since its last
  report to `public.cpu_usage`) and takes the higher of that and the owner's
  last reading of Vercel's figure plus what was counted since. The month
  follows the reset day set with `vercel-usage`.

  | Used | Stage | What happens |
  |---|---|---|
  | below 60% | normal | Nothing changes. |
  | 60% | notice | A note on every page and one alert. |
  | 70% | slow | Upkeep runs three times less often; background AI writing, the model check-in, Hindi, long-video, course, companion and question work and the TeraBox archive wait; writing the owner asks for still runs; the database timer calls the worker every 2 hours and the dispatcher every 3; auto-refresh stops. |
  | 80% | stop | Only publishing, the System check and the video worker (`/api/render/*`) are served to machines; everything else gets 503 from the proxy. The database timer calls only `/api/cron/publish`, and only for a post GitHub has not sent 20 minutes after its time. AI writing from the app's buttons waits for the reset (ChatGPT batches still work). |
  | 95% | pages only | The video worker is refused too. Pages, sign-in and publishing remain. |

  Each stage raises one alert a month (key "Vercel allowance:"). Posts keep
  going out from GitHub at every stage. Pages and `/learn` still use CPU, so
  100% remains possible with heavy page use; the guard makes it unlikely, not
  impossible. If the guard's database part fails, the timer and the app carry
  on as if it were normal.
- **Backblaze downloads:** a ledger of reads (`src/lib/storage/read-budget*`)
  keeps enough for the day's scheduled posts. Light preview copies of about
  3 MB are used for watching videos in the app.
- **AI cost:** paid models run only within a budget the owner sets. The
  order in which models are tried is the owner's (model routing in the app).
- **GitHub minutes** are free while the repository is public. If it becomes
  private, keep within about 1,000 minutes a month (see `template-sync.yml`).

## 7. Diagnostics

- **Publishing runs:**
  - list: `gh run list -R rpsj2230/creator-engine --workflow publish-direct.yml`
  - log: `gh run view <id> -R rpsj2230/creator-engine --log`
  - or the `report_failures_days` and `check_post` inputs above.
- **CPU guard:** run `vercel-usage` with nothing typed (Actions → vercel-usage,
  or `gh api -X POST repos/rpsj2230/creator-engine/actions/workflows/vercel-usage.yml/dispatches -f ref=main`;
  `gh workflow run` needs GraphQL, which Claude Code sessions cannot use).
  It prints this month's use, the app's own count, the last reading, the
  reset time and the stage. Publishes and changes nothing. With inputs:
  `-f 'inputs[used]=1h 25m' -f 'inputs[cycle_ends]=2027-01-31 13:00'`.
- **System check (needs Vercel live):**
  `GET <app>/api/cron/system-check` with the header
  `Authorization: Bearer <CRON_SECRET>`, or the System check page in the app.
  - It has many switches, and **several of them change data** (rewrite,
    rerender, respread, merge and others). Read the route
    (`src/app/api/cron/system-check/route.ts`) before using any switch.
  - Read-only checks used recently: `?courseplan=1`, `?archiveplan=1`,
    `?igresults=1`, `?ytanalytics=1`, `?bucketcheck=<bucket>`.

## 8. Working rules (the owner's preferences)

- **Answers:** formal, concise and in plain language. Say what was done and
  what was verified. Show times in IST.
- **Publishing:** never publish or schedule posts on Claude's own initiative.
  Do it only when the owner asks, and confirm before any other action that
  is public or hard to reverse.
- **Owner's decisions, never Claude's:**
  - turning on paid AI or setting its budget;
  - changing privacy settings;
  - upgrading Vercel or any other paid plan;
  - adding repository secrets;
  - merging or deleting personal facts (never automatic).
- **Git:**
  - push to `main` in few, grouped pushes (Vercel Hobby limits);
  - no pull requests unless asked;
  - no AI model names in commits, code or documents.
- **Data safety:**
  - never push unencrypted backups or tokens;
  - test with `npm test`, `npm run typecheck` and lint before pushing; add
    tests for new logic (pure `*-core.ts` modules are tested directly in
    `tests/`).
- **Clients:**
  - code flows main → `client-template` branch → clients, never back;
  - the owner's own data and notes never reach the template or clients;
  - a new owner-only file must be listed in `template/exclude.txt`. This file
    and `CLAUDE.md` are listed there.
  - `scripts/build-template.sh` fails if the owner's names or addresses leak.
- **Interface:** the owner prefers no extra app screens for one-off jobs. Use
  a workflow input or a session task instead.
- **Third-party content:** do not copy it wholesale (scripts, images,
  articles). Stock media is used under its licence, with credits.
- **The owner's likeness:** the owner's face, clips, voice recordings and any
  samples made from them are never committed (the repository is public),
  never sent to outside services, and never kept in GitHub Actions caches,
  artifacts or logs. The worker downloads them into temporary folders and
  removes them after each job. Never remove or crop away a watermark from
  someone else's footage; use only clips without one. Exceptions agreed by
  the owner on 10 December: the graphics cards of Modal, Kaggle and Google
  Colab ("Graphics cards" in section 10) may receive a prepared look and a
  post's voiceover for a lip-sync, in a temporary folder deleted after each
  job. Never the clips, photos or voice recordings themselves, and nothing
  of the owner's in a Modal image, a Kaggle notebook's output or any log.
  The providers never receive `CRON_SECRET`: only a key for one run.
- **Updates:** keep this file up to date for the next session.

## 9. Key files

| Area | Files |
|---|---|
| Publishing | `src/lib/social/publish.ts`, `queue-publishing.ts`, `meta.ts`, `youtube.ts`, `handles-core.ts` and `handles.ts` (account names per channel), `publish-retry-core.ts`, `publish-direct-core.ts`, `scripts/publish-direct.ts`, `scripts/check-post-video.ts` |
| Timers | `supabase/migrations/0026_database_timer.sql`, `0036_lighter_timer.sql`, `0037_github_publisher_trigger.sql`, `src/lib/upkeep*.ts`, `src/app/api/cron/*` |
| Writing and quality | `src/lib/ai/*` (gateway, routing), `src/lib/content/produce.ts`, `quality.ts`, `series.ts`, `long-videos.ts`, `course-ai-decoded.ts` |
| Video | `scripts/render-worker.ts`, `src/lib/media/*` (ffmpeg, teaser, story cuts, footage, covers) |
| Storage | `src/lib/storage/*` (pool, B2 via S3, mirror copies, read budget, TeraBox, archive, clean-up) |
| Owner's to-dos | `src/lib/owner-todos-core.ts` (items, "Mark as done", "Check now") |
| Bulk actions | `src/lib/content/bulk-core.ts`, `src/components/in-place-bulk-bar.tsx`, `src/app/row-actions.ts` |
| CPU guard | `src/lib/cpu-guard-core.ts` (stages, pure, tested), `cpu-guard.ts`, `cpu-meter.ts`, `src/proxy.ts`, `src/components/cpu-guard-banner.tsx`, `supabase/migrations/0038_cpu_guard.sql`, `scripts/vercel-usage.ts`, `.github/workflows/vercel-usage.yml` |
| Presenter | `src/lib/media/presenter-core.ts` (rules, pure, tested), `presenter.ts`, `presenter-lipsync.ts` (parts, safety net), `src/app/presenter-actions.ts`, `src/components/presenter-settings.tsx`, `src/app/api/render/presenter-waiting`, `presenter-claim`, `presenter-part-complete`, `presenter-complete`, `.github/workflows/presenter.yml`, `scripts/presenter-worker.ts`, `scripts/presenter/*` (set-up, lip-sync, sharpening, cut-out, cloned voice; `fast.py` the faster engine), `scripts/render-worker.ts` (cloned voice, `joinPresenterParts`, covers), `src/lib/media/cover.ts` (covers with the owner: `coverPlan`, `styledCoverAss`, `styledCoverArgs`), `src/lib/media/cover-style-core.ts` (the ten styles, rotation, campaigns; pure, tested), `presenter-settings-core.ts` (the settings forms' rules), `src/components/cover-style-preview.tsx`, `cover-style-form.tsx`, `campaign-cover-style.tsx`, `supabase/migrations/0039_presenter_choice.sql`, `0040_presenter_lipsync.sql`, `supabase/one-off/presenter-from-storage.sql` (set-up without the app), `src/lib/storage/presenter-inbox-core.ts` and `presenter-inbox.ts` (emptying its folder once the app runs); graphics cards: `src/lib/media/presenter-gpu-core.ts` (order, allowances, leases, run keys; pure, tested), `presenter-gpu.ts`, `src/app/api/render/presenter-gpu`, `scripts/presenter/gpu_chain.py` (the workflow's `gpu` job), `remote_run.py` (Kaggle, Colab), `modal_app.py`, `remote_worker.py`, `supabase/migrations/0041_presenter_gpu.sql` |
| Clients | `template/`, `scripts/build-template.sh`, `docs/clients/` |

## 10. The owner as presenter

Version 1 built on 9 December 2026 and replaced the same day by version 2,
at the owner's request; not deployed yet (Vercel is paused).

- **What it does:** a video shows the owner, lip-synced to the script in
  their cloned voice: full screen for the hook (3 to 5 seconds of a short
  video; 1 to 2 minutes of a long one, ending at a scene or chapter break),
  then in a circle with a ring in the brand's accent colour to the end. The
  outfit changes from video to video. Covers show the owner on 80% of posts
  in ten styles (see "Covers" below), the rest are the usual covers. Only a
  video in the owner's cloned voice can have such a cover, and "Do not show
  me" on a post rules it out too. Cut-outs are head and shoulders with a
  soft shadow (the owner found a white outline and a cut-off hand unnatural
  on a photo, so neither is used). The outline is traced by a portrait model
  (BiRefNet, MIT, run on the worker; the owner found MediaPipe's own outline
  too soft at the sides), so ears, jaw and hair have crisp edges and a door
  edge beside the head is left out. Since 10 December (the owner found the
  expression odd on the first covers made with it): the cut-out is taken from the
  calmest frame of the look, mouth closed, eyes open, facing the camera
  (`calm_frame` in `presenter.py`), not the frame with the widest mouth; it
  stands on the brand's own backdrop (the background colour with a soft
  glow of the accent colour, `backdropFilter` in `cover.ts`), not on a
  blurred stock picture; and on a vertical cover a watermark set at the
  bottom moves to the top corner on the same side, clear of the owner
  (`coverWatermarkPosition`). Looks prepared before then keep their old
  cut-out until prepared again.
- **Settings → Presenter** (owner only, stored in the Brand Kit's
  `identity.presenter`):
  - the switch, and the owner's confirmation that the clips and recording
    are theirs (both needed before anything is prepared);
  - the voice recording (an audio file in the Media library: 20 to 30
    seconds of clear speech, no music);
  - which videos show the owner: every English video, short and long (the
    default); short videos only; or only posts switched on one by one;
  - where the cloned voice is used: every English video (the default), or
    only presenter videos;
  - covers that show the owner: 80% (the default; the owner's choice on 11
    December), or none, 20%, 50% or all; a stable choice per post
    (`coverShare`; the older `covers` setting is read as none 0, half 80,
    all 100);
  - cover styles and photos (below, "Covers");
  - the side of the circle: lower left (the default) or lower right. In
    short videos it sits below the captions, its foot at 81% of the height
    (`PRESENTER_CIRCLE_FOOT`, the owner's choice on 10 December; on 11
    December they compared it with the bottom-left corner and kept 81%,
    because in the feed the apps' name and caption would cover the
    circle; do not move it lower), and the
    captions of a presenter video run higher, just under the board
    (`CAPTION_LAYOUT.presenterBottom`); the boards are
    drawn a little higher and smaller (`PRESENTER_BOARD_AREA`), board scenes
    use the dark board, and the opening title card and any board on the hook
    are left out. In long videos it sits in the lower corner of the 16:9
    frame, clear of the boards;
  - **looks:** up to 12 clips of the owner (one outfit each, face to camera,
    talking, 8 to 30 seconds; only the first 8 seconds are used, played
    forwards and back). Each is prepared once: the 9:16 look, a 16:9
    close-up for long videos (`wideHdAssetId`) and a cut-out for covers
    (`cutoutAssetId`). "Blur the background" is for busy backgrounds. Looks
    can be paused, prepared again or removed. Videos take the look used
    longest ago. Since 11 December a look also gets a still (the calm
    frame, `stillAssetId`) and where the face is in it and in the cut-out
    (`stillFace`, `cutoutFace`); looks prepared before then have neither
    and draw only the older cover until prepared again.
- **Covers (built 11 December at the owner's request; not deployed):**
  - Ten styles (`BUILT_IN_STYLES` in `src/lib/media/cover-style-core.ts`;
    samples approved by the owner): full photo with a dark fade, words
    behind me, me left with words right, colour pop, photo above with words
    below, big face close-up, black and white, circle like the video,
    poster card, brand-colour duotone. Each is drawn for the vertical cover
    (1080×1920, words inside the middle every crop shows) and the 16:9
    thumbnail (1280×720, the owner on one side, words and watermark on the
    other; "words behind me" becomes words beside). Drawing:
    `coverPlan`, `styledCoverAss`, `styledCoverArgs` in `cover.ts`; the
    render worker falls back to the usual cover if a style cannot be drawn.
  - In Settings → Presenter → Cover styles the owner switches styles on or
    off and adds their own (`customStyles`, up to 20) from parts: how they
    appear (photo, close-up, cut-out, circle, card, split), side, words,
    backdrop, colours, key words; parts that do not go together are settled
    the same way every time (`fixStyle`), and a sketch shows the result.
  - Which style: a post made again keeps its cover; a campaign keeps one
    style, the owner's choice on the campaign page (Cover style; stored in
    `campaignStyles`) or else its first cover's; otherwise the style used
    longest ago (`pickCover`, history of the last 40 covers in
    `coverHistory`). The claim route records each choice.
  - Which picture: the video's own look when it shows the owner, otherwise
    any ready look, and the owner's photos, the one used longest ago first.
  - **Photos** (Settings → Presenter → Photos of me for covers, up to 24,
    `photos`): images the owner uploaded; each is prepared once on the
    presenter workflow (`presenter.py photo`: upright, at most 2160 px, the
    face found, a cut-out), before any look. They are tagged `presenter`,
    so never used as scene pictures, also after removal. HEIC cannot be
    read (JPEG, PNG or WebP only).
- **Without the app** (`supabase/one-off/presenter-from-storage.sql`, run by
  the owner in the SQL Editor): a drop folder for while the app is down. The
  owner uploads one voice recording, their clips and any photos to the
  private Storage bucket `media`, folder `<brand id>/presenter` (any case).
  The file adds them to the Media library (clips and photos tagged
  `presenter`, all marked as uploaded by the owner so the clean-up keeps
  them) and saves `identity.presenter`: on, the owner's confirmation, the
  defaults above, the largest recording as the voice and the clips as
  waiting looks, 12 at most (its file name is the look's name; "blur" in
  the name blurs the background). Its result lists files put anywhere else
  (`files_in_wrong_place`), to be moved in Storage. It can be run again: it
  never deletes, keeps looks already saved and choices changed later in
  Settings. Once the app runs, the looks are prepared, and the worker's
  upkeep (`inbox`, every 3 hours; `src/lib/storage/presenter-inbox*.ts`)
  copies each file in the folder to Backblaze and points its record there,
  then removes the Supabase original on a later run, after every link to it
  has expired. Records keep their ids, so the settings need no change.
  Without Backblaze connected, the files stay and work from Supabase.
- **Per post:** the post page has "Follow Settings / Show me / Do not show
  me" (`content_items.presenter`, migration `0039`). After a change,
  Regenerate voiceover so the voice matches. Videos made before the presenter
  was switched on keep the narrator unless their voiceover is regenerated.
- **Not covered:** carousels, and Hindi and Hinglish posts. A long video's
  Instagram teaser is cut from its opening, so it shows the owner too.
- **How it runs (GitHub Actions, free, CPU only):**
  - Voice: the render worker (`render.yml`) sets up Chatterbox only when a
    voiceover in the cloned voice waits, voices the post with
    `scripts/presenter/voice.py` and tags it `cloned-voice`. If cloning
    fails, the brand's narrator reads it and the video has no presenter.
  - Lip-sync engine (since 10 December): the set-up converts MuseTalk's two
    networks to OpenVINO (Apache 2.0, installed without its usage-reporting
    package) and checks them against PyTorch (`presenter.py convert`,
    `scripts/presenter/fast.py`). Each part then makes its first batch with
    both and uses OpenVINO only when the faces match (at most 0.5 levels of
    255 on average and 16 on any pixel); otherwise, or if OpenVINO fails at
    any point, it carries on with PyTorch as before. The part's result says
    which (`engine`). `PRESENTER_ENGINE=torch` turns it off. Measured on
    the real model on 10 December (4-core CPU): the conversion takes about
    2.5 minutes, needs up to 13 GB of memory (GitHub's runners have 16) and
    3.6 GB of disk (removed again if it fails); the faces match PyTorch
    (0.0002 levels on average, 1 at most; the finished clips PSNR 49 dB);
    a circle frame takes about 2.0 seconds against PyTorch's 2.8 (about 30%
    less).
  - Further speed ideas tried on 10 December, with samples sent to the
    owner (the same 4 seconds made each way); none is built, the owner
    decides: A, a lighter picture decoder (TAESD, MIT, 10 MB): about 1.1
    seconds a frame even with PyTorch, slightly greyer stubble and softer
    teeth up close; B, 8-bit weights for OpenVINO: no faster here, dropped;
    C, the circle at 20 frames a second instead of 25: a fifth fewer frames,
    slightly less smooth.
  - Lip-sync: when such a video is claimed, the app plans it
    (`lipsyncPlan`): a full-screen part at 30 frames a second over the hook,
    then circle parts at 25 a second (`presenter_lipsync`,
    `presenter_lipsync_parts`, migration `0040`). Since 10 December the parts
    are sized so a video's work is shared by all the jobs
    (`lipsyncPartWork`): each part is between 240 (`PART_MIN_FRAMES`, about
    10 minutes) and 900 (`PART_FRAMES`, about 45 minutes) circle frames'
    work, a full-screen frame counting 1.5 (`FULL_FRAME_WORK`), and a short
    hook stays one part. The video waits until every part is done.
  - The presenter workflow (`presenter.yml`) asks `presenter-waiting`, then
    starts up to 14 jobs side by side (`LIPSYNC_WORKERS`, also capped in the
    workflow; GitHub runs 20 jobs at a time for a free account, the rest are
    left for publishing and the other workflows). The public model files
    (about 4 GB) are kept in GitHub's cache (key from `models.py`), saved by
    one job right after the set-up, before anything of the owner's is
    fetched; the cache holds 10 GB for the repository, shared with the local
    writer's model (4.7 GB) and the voices, so the least used may be dropped
    and downloaded again. Each runs `scripts/presenter/setup.sh`
    (MuseTalk, Real-ESRGAN, MediaPipe at fixed versions, checked by checksum;
    the 1 GB portrait model for cut-outs is fetched only by a job that
    prepares a look, which needs about 8 GB of memory for it)
    and `scripts/presenter-worker.ts`, which takes parts first, then looks,
    from `presenter-claim`, makes them with `presenter.py lipsync` or
    `prepare`, stores them in the brand's storage and reports them
    (`presenter-part-complete`, `presenter-complete`). A job takes no new
    work after about 4 hours, stops lip-sync by about 5 hours, and is ended
    by GitHub at 5.5 hours.
  - A part that fails is tried up to 3 times; a part left unfinished for
    2.5 hours is taken again. A lip-sync not finished in 30 hours, or with a
    part that used up its tries, is given up: the video is made without the
    presenter and the owner is told. A download refused for the day's
    storage allowance puts the work back without counting a try.
  - The app starts the workflow when work is queued. The hourly dispatcher
    (`/api/cron/dispatch`) starts it again when parts or looks wait and no
    run is going, at most every 3 hours (`presenterRunHold`).
  - The render worker downloads the finished parts, joins them and lays
    them on with FFmpeg (`src/lib/media/ffmpeg.ts`), and draws the cover
    with the cut-out (`src/lib/media/cover.ts`).
- **Graphics cards (built 10 December, not deployed; needs migration
  `0041`):**
  - Order: Modal, then Google Colab, then Kaggle, then GitHub's workers
    above (`GPU_PROVIDERS`). Colab comes before Kaggle because it starts at
    once; Kaggle keeps a run in its queue for about 30 minutes first. A provider is tried only when its repository secrets are set
    (Modal: `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET`; Kaggle:
    `KAGGLE_USERNAME` and `KAGGLE_API_TOKEN`, or the older `KAGGLE_KEY`;
    Colab: `COLAB_CREDENTIALS`). The repository variable `PRESENTER_GPU` =
    `off` turns them all off. Only lip-sync parts go to them; looks are
    prepared on GitHub as before.
  - The presenter workflow's `gpu` job runs before GitHub's workers:
    `gpu_chain.py` asks the app (`/api/render/presenter-gpu`, with
    `CRON_SECRET`) which providers may be tried now. The app counts each
    one's free allowance from its own runs (Modal 25 hours per 30 days,
    Kaggle 25 per 7 days, Colab 3 a day) and rests a provider for 6 hours
    after a failure (`presenter-gpu-core.ts`). Starting a run gives a key for
    that run only (`pw1.…`, signed with `CRON_SECRET`, valid 6 hours, 12 at
    most). The key is accepted only to claim lip-sync parts, to report the
    parts its run holds (and only the file the app named for each), to
    download the look and voice of those parts, and to end its own run. Each
    provider's tool receives only that provider's keys.
  - The machine (a T4 each): Kaggle gets a private notebook
    (`creator-engine-presenter`, pushed as a script), Colab a fresh machine
    (`colab run --gpu T4`), Modal a function whose image holds the public
    models. Each fetches `scripts/presenter` from the public repository at
    the workflow's commit, sets up with `PRESENTER_DEVICE=cuda` (PyTorch
    with CUDA 12.1; OpenVINO is not used on a card) and runs
    `remote_worker.py`, which claims parts until none is left. A claimed part
    is held for 30 minutes (`lease_until`); when the run ends, the parts it
    still holds go back at once. `remote_run.py` passes on the set-up's and
    the worker's output line by line (`relay`): Colab shows only what the
    script itself prints and stops a run that is silent for 30 minutes. A
    step that runs out of time is stopped with everything it started.
  - Side by side (built 10 December at the owner's request): one provider
    works at a time, unless the waiting parts need more than about an hour
    of one card's time (`GPU_SIDE_BY_SIDE_MINUTES`; reckoned at 0.2 seconds
    a frame and half a minute a part, `gpuCardMinutes`). Then the first two
    in the order start together (`GPU_SIDE_BY_SIDE`; Colab and Kaggle while
    Modal is unused), each taking the next part waiting, so they can work on
    different videos or different parts of one; no part is made twice (each
    is held by one run's lease). A single short (about 9 minutes of card
    time) or one 8-minute long video (about 54) stays on one card; two long
    videos or more go side by side. The app gives `cardMinutes` and `slots`
    with `plan` and `status`; the step watches every run in one `status`
    call a minute (`runIds`), so two runs cost the app no more. If one of
    the two stops, its parts go back and the other takes them; no provider
    is started in the step's last 90 minutes, nor after a run's worker ended
    of itself (its time, or the day's storage allowance), when GitHub's
    runners take what is left. Checked on 10 December against a stand-in
    app with fake Colab and Kaggle tools: a big batch (both start, all made),
    a small one (Colab only), Colab failing in each mode (Kaggle finishes),
    and Colab's worker ending early (GitHub takes the rest).
  - Watching: a provider that has not claimed within 30 minutes (Kaggle:
    60, for its queue; `GPU_START_MINUTES`), falls silent for 20, or ends with parts left is stopped (its parts go back) and
    the next is tried. A part that fails on a card for a reason of the
    machine goes back without using a try. A run takes no new part after 4
    hours, and the job hands over by about 5 hours. GitHub's workers then
    start, as many as what is left needs (up to 14), or none. Looks waiting
    to be prepared wait for the `gpu` job too (it runs only when lip-sync
    parts wait, and looks are rare after the first ones).
  - Test (no app, no likeness): Actions → presenter → Run workflow with
    `gpu_test` = `kaggle`, `colab` or `modal`. It sets up that provider and
    times the models on random numbers (`presenter.py bench`), printing a
    `BENCH` line. Results on 10 December, both a Tesla T4 at about 0.2
    seconds a frame (0.15 for the model, 0.04 to 0.05 to sharpen the
    mouth), about 13 times GitHub's CPU:
    - Kaggle: set-up 2.3 to 2.4 minutes, but the notebook waited in
      Kaggle's queue for about 30 minutes first (second test: queued 3
      minutes after the push, running at 33, complete at 37; the log shows
      each change in the notebook's state).
    - Colab: the card at once, set-up 2.8 minutes, the whole test 4
      minutes. Its notebook settings (`MPLBACKEND` pointing at Colab's
      inline charts) are kept out of the set-up (`job_env` in
      `remote_run.py`); with them, the set-up failed.
    - Modal: not tested (no card on file).
    With `gh`: `gh api -X POST
    repos/rpsj2230/creator-engine/actions/workflows/presenter.yml/dispatches
    -f ref=main -f 'inputs[gpu_test]=kaggle'`.
  - The owner's set-up steps (given on 10 December): Kaggle: an account
    with the phone number verified, an API token from Settings → API, and
    the secrets `KAGGLE_USERNAME` and `KAGGLE_API_TOKEN`. Colab: a separate
    Google account; open a notebook once with a T4 to accept Colab's terms
    (not a TPU: the lip-sync needs an NVIDIA card; the runtime chosen in
    the browser does not matter to the app, which asks for its own T4 each
    time, but a runtime left connected should be ended: Runtime → Manage
    sessions → Terminate); in Google Cloud Shell run
    `gcloud auth application-default login
    --scopes=openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory`,
    add the contents of the credentials file it names (in Cloud Shell, a
    temporary folder; elsewhere
    `~/.config/gcloud/application_default_credentials.json`) as the secret
    `COLAB_CREDENTIALS`, then delete that file. Modal: needs a
    payment card on file; with one, a $0 spend limit at Settings → Usage.
    Secrets: GitHub → the repository → Settings → Secrets and variables →
    Actions → New repository secret (the owner adds them, not Claude).
- **Timings measured on 9 and 10 December (4-core CPU, as on GitHub's
  runner):** lip-sync about 2.6 seconds a circle frame and 3.8 a full-screen
  frame, plus about 2 minutes a part to load the models and read the voice;
  preparing a look about 11.5 seconds a
  frame for the 9:16 look plus the 16:9 close-up and cut-out (about an hour
  and a quarter for the 8 seconds used). A 60-second short is about 1,500
  frames in 6 to 9 parts of about 13 minutes each (finished in about half an
  hour once the jobs start, set-up included); an 8-minute long video about
  12,500 frames in about 16 parts of up to 45 minutes (about 10 hours of
  computer time, about 1.5 hours over 14 jobs). Each job downloads the
  look and the voice once per video (about 16 MB), so a short uses about
  150 MB of the day's Backblaze downloads. These are estimates from
  the measured speeds: the first runs on GitHub (after 31 December) will
  show the real figures, set-up time above all. Composing the video takes
  under a minute.
