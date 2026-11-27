# Deploying the Social Media app for a new client

This guide sets up a complete, separate copy of the app for a client: their own code repository, their own app address,
their own database and their own accounts. Nothing of yours, or of any other client, is copied: the copy starts from the
**`client-template`** branch, which holds only the code and an empty database.

**Time:** about 45 minutes for the app itself (steps 1–8). Connecting YouTube, Facebook, Instagram and LinkedIn (step 10)
takes longer, mostly waiting for those companies' screens.

**Throughout this guide:** `YOUR-APP-ADDRESS` means the client's app address, for example `social.clientname.com` or
`clientname-social.vercel.app`.

---

## How the pieces fit together

| Piece | Where it lives | Cost |
| --- | --- | --- |
| Code | The client's own GitHub repository, a copy of the `client-template` branch | Free |
| The app (web pages, background routes) | A Vercel project linked to that repository | Free *Hobby* plan for personal, non-commercial use; *Pro* for commercial use (see below) |
| Database and sign-in | A Supabase project | Free plan (two free projects per Supabase account) |
| Video and slide making, publishing | GitHub Actions in the client's repository | Free on a **public** repository |
| Uploaded media | Supabase Storage at first, then Backblaze B2 or Cloudflare R2 (connected inside the app) | Free tiers |

**Whose accounts?** Create the GitHub, Vercel and Supabase accounts in the **client's name** (with their email), and ask
them to invite you as a member. The client then owns their data and their bills, and nothing of theirs sits in your
accounts. Vercel's free Hobby plan is for personal, non-commercial use; for a business, use Vercel Pro on the client's
account.

**Why a public repository?** The video worker runs on GitHub Actions, which is free without limit on public repositories
but limited to 2,000 minutes a month on private ones, which the worker's regular checks alone would use up. The code holds
no passwords, keys or data: those live in the GitHub, Vercel and Supabase settings, which are never public.

**Have ready:** the client's email address, a password manager (for the passwords and keys you will create), and,
optionally, the client's own domain name.

---

## Step 1 — Create the database (Supabase, 5 minutes)

1. Go to <https://supabase.com> → sign in (or sign up) with the client's account → **New project**.
2. **Name:** for example `clientname-social`. **Database password:** press *Generate a password* and save it in the
   password manager. **Region:** the one nearest the client's audience (for India: *South Asia (Mumbai)*). Plan: *Free*.
   → **Create new project**. Wait about two minutes until it is ready.
3. Copy these four values into the password manager:

   | Value | Where to find it |
   | --- | --- |
   | **Project URL** | **Project Settings → Data API** (or the **Connect** button at the top), e.g. `https://abcd1234.supabase.co` |
   | **Publishable key** | **Project Settings → API Keys**, starts with `sb_publishable_` |
   | **Secret key** | **Project Settings → API Keys** → *Secret keys*, starts with `sb_secret_` (press the eye icon to see it) |
   | **Database connection string** | **Connect** → **Connection string** → method **Session pooler** → copy it, then put the database password in place of `[YOUR-PASSWORD]` |

4. Make up one more value and save it: the **worker password** (`CRON_SECRET`), a random string of at least 40 letters and
   numbers (let the password manager generate it, without symbols).

## Step 2 — Copy the code into the client's GitHub (3 minutes)

**Option A — the Deploy button (does steps 2 and 3 together).** Signed in to GitHub and Vercel with the client's accounts,
open:

<https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frpsj2230%2Fcreator-engine%2Ftree%2Fclient-template&project-name=social-media&repository-name=social-media&env=NEXT_PUBLIC_SUPABASE_URL%2CNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY%2CSUPABASE_SECRET_KEY%2CCRON_SECRET&envDescription=The%20three%20Supabase%20values%20from%20step%201%20and%20the%20worker%20password&envLink=https%3A%2F%2Fgithub.com%2Frpsj2230%2Fcreator-engine%2Fblob%2Fclient-template%2FDEPLOY.md>

- Choose the client's GitHub account and a repository name (e.g. `social-media`). **Untick** *Create private Git
  Repository* (see *Why a public repository?* above).
- Fill in the four values Vercel asks for (the table in step 3 says which is which) → **Deploy**.
- Then go straight to step 3, point 4.

**Option B — by hand**, if the button does not suit (for example, to use an existing repository). On any computer with
Git, replacing `CLIENT-ACCOUNT/REPOSITORY` with an **empty, public** repository you have just created in the client's
GitHub (**+ → New repository**, without a README):

```bash
git clone --branch client-template --single-branch --depth 1 https://github.com/rpsj2230/creator-engine.git social-media
cd social-media
rm -rf .git
git init -b main
git add -A
git commit -m "Social Media app"
git remote add origin https://github.com/CLIENT-ACCOUNT/REPOSITORY.git
git push -u origin main
```

(Claude Code can run these for you: give it the repository's address.)

## Step 3 — Create the app (Vercel, 5 minutes)

Skip points 1–3 if you used the Deploy button.

1. <https://vercel.com> → **Add New… → Project** → import the client's repository.
2. **Environment Variables** — add each of these:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL (step 1) |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (step 1) |
   | `SUPABASE_SECRET_KEY` | Secret key (step 1) |
   | `CRON_SECRET` | The worker password (step 1, point 4) |

3. **Deploy.** It takes about three minutes. (It can show errors until the database exists, after step 4.)
4. Note the app's address: **Project → Settings → Domains**. To use the client's own domain, add it there and follow
   Vercel's instructions for the DNS record. Then add one more environment variable, **`APP_URL`** = `https://YOUR-APP-ADDRESS`,
   and press **Deployments → ⋯ → Redeploy**.

The app runs in Vercel's Mumbai region (set in `vercel.json`).

## Step 4 — Create the tables (2 minutes)

In the client's GitHub repository:

1. **Settings → Secrets and variables → Actions → New repository secret**: name `SUPABASE_DB_URL`, value the database
   connection string from step 1 (with the password in it).
2. **Actions** tab. If GitHub asks, press **I understand my workflows, go ahead and enable them**.
3. Choose **database-update** on the left → **Run workflow** → **Run workflow**. After about a minute it shows a green
   tick: every table now exists, empty. (Running it again later is always safe: it only applies what is new.)

*Instead, by hand:* Supabase → **SQL Editor** → **New query** → paste the whole of `supabase/new-database.sql` from the
repository → **Run**. Keep the `SUPABASE_DB_URL` secret anyway: updates (step 9) use it.

## Step 5 — Sign-in settings (Supabase, 2 minutes)

Supabase → **Authentication → URL Configuration**:

- **Site URL:** `https://YOUR-APP-ADDRESS`
- **Redirect URLs:** add `https://YOUR-APP-ADDRESS/**` and, as a second address, the Vercel one
  (`https://YOUR-PROJECT.vercel.app/**`).

## Step 6 — The background workers (GitHub, 5 minutes)

1. In the client's repository: **Settings → Secrets and variables → Actions → New repository secret**, add:

   | Name | Value |
   | --- | --- |
   | `APP_URL` | `https://YOUR-APP-ADDRESS` (or the Vercel address) |
   | `CRON_SECRET` | The same worker password as in Vercel |

2. So the app can start a video the moment it is needed (instead of at the worker's next scheduled check), give it a
   GitHub token: GitHub (client's account) → profile picture → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**:
   - **Name:** `social-media-worker`; **Expiration:** one year (note the date to renew it);
   - **Repository access:** *Only select repositories* → the client's repository;
   - **Permissions → Repository permissions → Actions:** *Read and write*.

   **Generate token**, copy it, and add it in Vercel as the environment variable **`GITHUB_DISPATCH_TOKEN`** → **Redeploy**.

## Step 7 — The database timer (1 minute)

The database calls the app every ten minutes to keep writing, publishing and video making moving. Supabase → **SQL
Editor** → **New query** → paste, with the real address and worker password:

```sql
select private.set_timer_secrets('https://YOUR-APP-ADDRESS', 'THE-WORKER-PASSWORD');
```

→ **Run**. It answers *Saved. The timer starts calling the app within ten minutes.*

## Step 8 — First sign-in and the brand (10 minutes, with the client)

1. Open `https://YOUR-APP-ADDRESS` → enter the client's email and a password → **Create owner account** → confirm the
   email Supabase sends → sign in. *Only the first account can be created this way: sign-up closes by itself once the app
   has its owner.*
2. **Create the brand** (choose *Blank brand*), then go through **Brand Discovery** with the client.
3. **Setup and health → AI Gateway:** add at least one AI provider's key (several have a free tier; the page lists them),
   and set the monthly AI budget.
4. **Settings:** the posting schedule and time zone, the public site details (contact email, privacy and terms pages).
5. **Setup and health → System check** should show no red items apart from services not connected yet.

## Step 9 — Updates (only when you install them)

A client's copy **never updates itself** and has no way to fetch new versions: it has no update workflow and no link to
the source. It changes only when you, the provider, install a new version.

To install a new version for a client, by hand (about 5 minutes):

1. Take the latest template (the `client-template` branch) and replace the files of the client's repository with it,
   on a new branch called `app-update` (not on `main`), and push that branch.
2. In the client's repository: **Actions → database-update → Run workflow**, choose the branch **`app-update`** → **Run
   workflow**. Wait for the green tick: the client's database now has every new table and column.
3. Then bring the code in: **Pull requests → New pull request** → `app-update` into `main` → **Create** → **Merge**.
   Vercel deploys it in a few minutes.

The database goes first, so the new code never runs against an old database. If step 2 fails, stop there: the client's
app is unchanged. **Do not change files in the client's repository yourself**: the next update replaces them.

## Step 10 — Connect channels and extras

Follow [docs/CONNECT_SERVICES.md](docs/CONNECT_SERVICES.md), using the client's address and accounts:

- **YouTube** (a Google Cloud project), **Facebook and Instagram** (a Meta app), **LinkedIn** (a LinkedIn app). Create
  these developer apps in the client's own accounts. While an app is in *Testing*, only the people listed as its testers
  can connect; add the client's own account.
- **Storage:** Supabase's free storage is small (1 GB). In the app, **Setup and health → Storage**, connect a free
  Backblaze B2 or Cloudflare R2 account for the videos.
- **Voice, AI pictures, stock photos:** optional keys, each explained in that guide.
- **Phone alerts:** nothing to set up; the client installs the app from the browser and turns alerts on in Settings.

## Step 11 — Nightly backups (recommended, 2 minutes)

The repository already has the backup workflow. Add one more repository secret, **`BACKUP_PASSPHRASE`**: a random
passphrase of at least 20 characters (keep it in the password manager; without it a backup cannot be opened). Every
night a full, encrypted copy of the database is saved on the repository's `backup` branch. Details:
[docs/BACKUP.md](docs/BACKUP.md).

---

## If something does not work

| What you see | What to do |
| --- | --- |
| The app shows an error right after the first deployment | The database is not set up yet: do step 4, then open the app again. |
| **database-update** fails with *password authentication failed* | The connection string still has `[YOUR-PASSWORD]`, or a wrong password. Copy it again (step 1) and update the secret. |
| **database-update** says the database *already has the app's tables but no record* | The tables were made by hand without `new-database.sql`. If they are complete, run the workflow once with *mark_all_applied* ticked. |
| Sign-in emails link to the wrong address | Step 5: the Site URL and Redirect URLs. |
| Videos wait a long time to start | Step 6, point 2 (`GITHUB_DISPATCH_TOKEN`), and check that **Actions** is enabled in the repository. |
| Nothing happens in the background | Step 7 (the timer), and the `APP_URL` and `CRON_SECRET` secrets of step 6. **System check** says which part is missing. |
| *Create owner account* is not shown | The app already has its owner; sign in with that account. |

---

## For the owner of the source repository: how the template stays current

- The `client-template` branch of `rpsj2230/creator-engine` is **rebuilt automatically after every change to `main`**, by
  the **client-template** workflow (`.github/workflows/template-sync.yml`, a minute or two): code and database changes
  alike. New deployments start from it. Copies already deployed do not change until you install the update (step 9).
- **What it leaves out or replaces** (`scripts/build-template.sh`). The app icon is kept: every copy carries the owner's
  brand icon.
  - the owner's setup notes (`SETUP_CHECKLIST.md`), and developer tests whose sample data names the owner's brand;
  - the owner's brand template (`src/lib/templates-own.ts`, empty in the template);
  - the owner's web addresses, replaced with placeholders.

  It then checks that none of these is left, and stops without saving if one is.
- **The owner's data is never in the code.** It lives only in the owner's Supabase project and in the `backup` branch
  (encrypted), which the template never touches. A client's copy starts with an empty database.
- **Database changes** are files in `supabase/migrations`. A new file added to `main` is in the template a minute later,
  and `supabase/new-database.sql` (all of them in one file) is rebuilt with it, so a new deployment always gets the latest
  structure. An existing client gets it when you install the update (step 9), database first.
- **Workflow files:** GitHub does not let the built-in token write them. Until the source repository has a secret
  **`TEMPLATE_SYNC_TOKEN`** (a fine-grained token with *Contents* and *Workflows: Read and write* on `creator-engine`), a
  change to a workflow file stays out of the template, and the run shows a warning saying so. Everything else is updated.
- **To leave something new out of the template**, add its path to `template/exclude.txt`. **To give clients a different
  version of a file**, put that version under `template/overlay/` at the same path.
