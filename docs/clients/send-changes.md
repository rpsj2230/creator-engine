# Part 3 — Send changes to clients

**The flow is always: your project → the blank template → each client's copy.**

- You change only your own project (`main`).
- The blank template (the `client-template` branch) is made from it: your code and an empty database, nothing of yours.
- Clients get only the template: their copy is created from it, and every update comes from it, only when you send it.
  Nothing goes from your project to a client directly, and nothing comes back from a client.

## Sending an update

A client's copy **never updates itself** and cannot fetch anything from you. It changes only when you send an update, in
your repository: **Actions → send-to-clients → Run workflow**.

- **Client:** a short name from `CLIENTS`, or `all`.
- **Preview** (ticked by default): nothing is sent. The run's summary page lists each client with **how far their copy is
  behind the template**: how many changes on your main branch it is missing, and how many files differ (each client's
  section lists the changes and the files).
- **Preview unticked:** sends. For each client, in 2 to 4 minutes:
  1. the blank template is brought up to date from your latest main (the `client-template` branch), and that exact
     version is what every client gets;
  2. the new version is staged in the client's repository (on a branch called `app-update`, not deployed);
  3. the client's own **database-update** workflow runs on it: their database gets every new table and column (their
     database password never leaves their repository);
  4. only if that succeeded, their `main` branch moves to the new version, and Vercel deploys it.

  If the database update fails, nothing changes for that client, and the summary says why.

Each client is a separate job that sees only that client's token. If a token is missing or has expired, that client's
result says so by name (fix: a new token in that client's account, replacing their `CLIENT_TOKEN_…` secret); the other
clients are not affected. A shared `CLIENTS_TOKEN` secret, if you set one, is used only for a client without a token of
their own.

**Do not change files in the client's repository yourself**: the next update replaces them. A copy made before the
template existed has no database-update workflow: tick **Skip the database update** for its first send, then in their
repository run **database-update** once with *mark_all_applied* (if their database is complete).

## How the template stays current

**The template.** The `client-template` branch of `rpsj2230/creator-engine` holds the clean copy that clients get. It is
rebuilt from `main` **every night** (the **client-template** workflow, or **Run workflow** on it at any time), and the
send-to-clients button brings it up to date before it sends, so code and database changes on main always reach the
template first and clients from there. (It is not rebuilt after every single push to main, to save GitHub minutes.)

- **What it leaves out or replaces** (`scripts/build-template.sh`). The app icon is kept: every copy carries the owner's
  brand icon.
  - the owner's setup notes (`SETUP_CHECKLIST.md`), and developer tests whose sample data names the owner's brand;
  - the owner's brand template (`src/lib/templates-own.ts`, empty in the template);
  - the owner's web addresses, replaced with placeholders;
  - the send-to-clients button and its scripts (your tools, not the client's).

  It then checks that none of these is left, and stops without saving if one is.
- **The owner's data is never in the code.** It lives only in the owner's Supabase project and in the `backup` branch
  (encrypted), which the template never touches. A client's copy starts with an empty database.
- **Database changes** are files in `supabase/migrations`. A new one reaches the template with the next rebuild, and
  `supabase/new-database.sql` (all of them in one file) is rebuilt with it. An existing client gets it when you push.
- **Version:** each template carries `.template-version` (the main commit it was built from); the send-to-clients button compares
  it with each client's copy.

**Tokens.**

- **One per client**, made in that client's GitHub account for their one repository (Part 2, step 2), saved in your
  repository as `CLIENT_TOKEN_<NAME>`. It can write to that one repository and nothing else.
- **`TEMPLATE_SYNC_TOKEN`** (set it once): a fine-grained token of your own account for `creator-engine` only
  (**Contents** and **Workflows**: *Read and write*). GitHub does not let a workflow change workflow files with its
  built-in permission, so without this token a change you make to a file in `.github/workflows` does not reach the
  template (the run warns you), and therefore not the clients either. Everything else does.

**Making the repository private** (Settings → General → Danger Zone → Change visibility): nothing else needs changing;
the Vercel project and every workflow keep working. From then on GitHub counts the workflows' minutes against your
account's monthly allowance. To keep within about 1,000 minutes a month:

- the video worker starts only when there is work (no timers), makes everything waiting in one run, and encodes with a
  faster setting;
- the other workers have no GitHub timer (the database timer does their work every 10 minutes, and Vercel's daily timer
  is a second safety net);
- **System check → GitHub minutes** shows the month's minutes against the budget, and you get an alert at 80%
  (`GITHUB_MINUTES_BUDGET` in Vercel changes the budget; default 1,000);
- the biggest users are long videos (about 10–25 minutes each) and re-made videos; the open-model writer, if switched on,
  also uses many minutes.

**To leave something new out of the template**, add its path to `template/exclude.txt`. **To give clients a different
version of a file**, put that version under `template/overlay/` at the same path.
