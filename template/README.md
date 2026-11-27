# Social Media

An AI-powered social media engine for one brand: it plans campaigns, writes
posts in the brand's voice, makes short and long videos and carousel slides,
asks the owner to approve each one, and publishes to YouTube, Instagram,
Facebook and LinkedIn.

This repository is a clean copy for a new installation. It holds the code and
the empty database structure only; no one else's data is in it.

- **Set it up:** [DEPLOY.md](DEPLOY.md), step by step.
- **Connect YouTube, Facebook, Instagram, LinkedIn, voices and storage:**
  [docs/CONNECT_SERVICES.md](docs/CONNECT_SERVICES.md).
- **The database:** `supabase/new-database.sql` creates every table in an empty
  Supabase project; the files in `supabase/migrations` are the same, one update
  at a time. The `database-update` workflow applies them for you.
- **Updates** arrive by themselves every night through the `get-updates`
  workflow (see DEPLOY.md, step 9).

Please do not change files in this repository: each update replaces the code
with the latest version.
