# Nightly database backups

Every night at 2:07 am (India time) the `database-backup` workflow makes a full copy of the Supabase database and saves it on
this repository's `backup` branch. The last 30 nights are kept, one folder per night (`nightly/YYYY-MM-DD/`).

Each night has three files and a checksum list:

| File | What it holds |
|---|---|
| `roles.sql.gz.gpg` | The database's roles |
| `schema.sql.gz.gpg` | Its structure: tables, rules, functions |
| `data.sql.gz.gpg` | All the rows, including sign-in accounts |
| `SHA256SUMS` | Checksums of the three files |

**Every file is encrypted** (AES-256 with GnuPG) with the `BACKUP_PASSPHRASE` secret before it leaves GitHub's runner,
because this repository is public. Without the passphrase the files cannot be opened by anyone. You do not need to type it
to restore: the `database-restore` workflow decrypts with the GitHub secret, behind your GitHub sign-in (see Restoring).
Keep a copy in your password manager anyway, in case the secret is ever deleted. Each night's files are decrypted once more
before they are saved, to prove they open.

Uploaded files (videos, photos, slides) are not in the database; they live in Supabase Storage and your Backblaze bucket.

## Setting it up (once)

In GitHub: **Settings → Secrets and variables → Actions → New repository secret**, add two secrets:

1. `SUPABASE_DB_URL`: in Supabase, press **Connect**, choose **Session pooler**, and copy the connection string. Put your
   database password in place of `[YOUR-PASSWORD]` (reset it under Database → Settings if you do not have it).
   The direct connection does not work from GitHub, which has no IPv6.
2. `BACKUP_PASSPHRASE`: a long random passphrase, at least 20 characters. Generate it in your password manager and save it
   there.

Then **Actions → database-backup → Run workflow** once to check it. The System check in the app shows when the last backup
was made.

## Restoring

### From GitHub, without the passphrase (recommended)

1. Create the database to restore into: normally a new Supabase project. Copy its **Session pooler** connection string from
   **Connect** and put its database password in it.
2. In GitHub: **Settings → Secrets and variables → Actions → New repository secret**: `RESTORE_DB_URL` = that string.
   (Putting the live project's string here restores over today's data instead.)
3. **Actions → database-restore → Run workflow**: the night (`YYYY-MM-DD`, or `latest`), and type `RESTORE` to confirm.

The runner checks the files' checksums, decrypts them with the `BACKUP_PASSPHRASE` secret, and loads them in one
transaction: either everything is restored or nothing changes. Nothing decrypted leaves the runner, and the public log
shows only counts. Only someone signed in to GitHub with write access to this repository can run it, so your GitHub
sign-in (with its 2-step check) is what protects it. Then do step 4 below.

### By hand, on your own computer

1. Download one night's folder from the `backup` branch.
2. Decrypt the three files (GnuPG asks for the passphrase):

   ```bash
   for f in roles schema data; do gpg --decrypt "$f.sql.gz.gpg" | gunzip > "$f.sql"; done
   ```

3. Create a new Supabase project (or use the one to be restored), copy its connection string from **Connect**, and load the
   files in this order, as Supabase documents:

   ```bash
   psql \
     --single-transaction \
     --variable ON_ERROR_STOP=1 \
     --file roles.sql \
     --file schema.sql \
     --command 'SET session_replication_role = replica' \
     --file data.sql \
     --dbname "postgresql://..."
   ```

4. Point the app at the restored project (the Supabase address and keys in Vercel), then redeploy.

Notes from Supabase's restore guide:

- If `schema.sql` stops at lines that say `OWNER TO supabase_admin`, put `--` in front of those lines and run again.
- If `roles.sql` stops at `GRANT "postgres" TO "cli_login_postgres"`, put `--` in front of that line and run again.
- Saved keys and sign-ins (AI provider keys, the YouTube, Facebook, Instagram and LinkedIn connections) are kept in Supabase
  Vault, which is locked with the original project's own key. In a new project they cannot be opened: enter the AI keys
  again and press Connect on each channel. Everything else (posts, knowledge, brand, settings) comes back as it was.
