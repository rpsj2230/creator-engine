# Part 2 — Deploy the app to a new client

This guide sets up a complete, separate copy of the app for a client: their own code repository, their own app address,
their own database and their own accounts. Nothing of yours, or of any other client, is copied: the copy starts from the
**`client-template`** branch, which holds only the code and an empty database.

**Time:** about 45 minutes for the app itself (steps 1–8). Connecting YouTube, Facebook, Instagram and LinkedIn (step 9)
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
| Video and slide making, publishing | GitHub Actions in the client's repository | The client's GitHub allowance: 2,000 minutes a month free on a private repository |
| Uploaded media | Supabase Storage at first, then Backblaze B2 or Cloudflare R2 (connected inside the app) | Free tiers |

**Whose accounts?** Each client has their **own** GitHub, Supabase and Vercel accounts, created in the client's name
(with their email); you keep the logins. The client then owns their data and their bills, nothing of theirs sits in your
accounts, and nothing of yours in theirs. Vercel's free Hobby plan is for personal, non-commercial use; for a business,
use Vercel Pro on the client's account.

**A private repository.** The client's repository is private, so nobody else can see their copy. The video worker then
uses the client's GitHub minutes: 2,000 a month on GitHub's free plan, plenty with the worker's savings (it starts only
when there is work). **System check → GitHub minutes** shows the month's use; in a client's Vercel, set
`GITHUB_MINUTES_BUDGET` to `2000` so it warns at the right point.

**Your code stays yours.** Your own repository is private too, and clients get no access to it. A client's copy changes
only when you send an update with the **send-to-clients** button, using a token that can write to that one client's
repository and nothing else.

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

## Step 2 — Put the app in the client's GitHub (10 minutes)

**In the client's GitHub account** (you are signed in with their login):

1. **+ → New repository** → a name such as `social-sharma`, **Private**, no README → **Create repository**.
2. A token for that one repository: profile picture → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**:
   - **Name:** `social-media-updates`; **Expiration:** one year (note the date to renew it);
   - **Repository access:** *Only select repositories* → this repository only;
   - **Repository permissions:** **Contents**, **Workflows** and **Actions**: *Read and write*. (Contents to send the
     code; Workflows because the app includes workflow files, which GitHub otherwise refuses to change; Actions to run
     the client's database update before their new code goes live.)

   **Generate token** and copy it.

**In your own GitHub account**, in your repository `rpsj2230/creator-engine` → **Settings → Secrets and variables →
Actions**:

3. **Secrets → New repository secret:** name `CLIENT_TOKEN_SHARMA` (the client's short name in capitals after
   `CLIENT_TOKEN_`; a hyphen in the short name becomes `_`), value the token.
4. **Variables → `CLIENTS`** (create it the first time): add one line for the client, the short name and then their
   account and repository, for example:

   ```
   sharma sharma-family/social-sharma
   ```

5. **Actions → send-to-clients → Run workflow:** client `sharma`, **Preview unticked** → **Run workflow**. About two
   minutes later the client's repository holds the app (the code and the empty database structure).

Then set up Supabase and Vercel in the client's own accounts (steps 1 and 3 to 8).

## Step 3 — Create the app (Vercel, 5 minutes)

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
repository → **Run**. Keep the `SUPABASE_DB_URL` secret anyway: every update you send uses it (see **Send changes to clients**).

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

2. **Required:** the video worker has no timer of its own (to save GitHub minutes), so the app must be able to start it.
   Give it a GitHub token: GitHub (client's account) → profile picture → **Settings → Developer settings → Personal
   access tokens → Fine-grained tokens → Generate new token**:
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

## Step 9 — Connect channels and extras

Follow **Connecting services for a client** at the end of this Guide, using the client's address and accounts:

- **YouTube** (a Google Cloud project), **Facebook and Instagram** (a Meta app), **LinkedIn** (a LinkedIn app). Create
  these developer apps in the client's own accounts. While an app is in *Testing*, only the people listed as its testers
  can connect; add the client's own account.
- **Storage:** Supabase's free storage is small (1 GB). In the app, **Setup and health → Storage**, connect a free
  Backblaze B2 or Cloudflare R2 account for the videos.
- **Voice, AI pictures, stock photos:** optional keys, each explained in that guide.
- **Phone alerts:** nothing to set up; the client installs the app from the browser and turns alerts on in Settings.

## Step 10 — Nightly backups (recommended, 2 minutes)

The repository already has the backup workflow. Add one more repository secret, **`BACKUP_PASSPHRASE`**: a random
passphrase of at least 20 characters (keep it in the password manager; without it a backup cannot be opened). Every
night a full, encrypted copy of the database is saved on the repository's `backup` branch. Details: `docs/BACKUP.md` in the repository.

---

---

## If something does not work

| What you see | What to do |
| --- | --- |
| The app shows an error right after the first deployment | The database is not set up yet: do step 4, then open the app again. |
| **database-update** fails with *password authentication failed* | The connection string still has `[YOUR-PASSWORD]`, or a wrong password. Copy it again (step 1) and update the secret. |
| **database-update** says the database *already has the app's tables but no record* | The tables were made by hand without `new-database.sql`. If they are complete, run the workflow once with *mark_all_applied* ticked. |
| Sign-in emails link to the wrong address | Step 5: the Site URL and Redirect URLs. |
| Videos are never made | Step 6, point 2 (`GITHUB_DISPATCH_TOKEN`, required), and check that **Actions** is enabled in the repository. |
| Nothing happens in the background | Step 7 (the timer), and the `APP_URL` and `CRON_SECRET` secrets of step 6. **System check** says which part is missing. |
| *Create owner account* is not shown | The app already has its owner; sign in with that account. |

---
