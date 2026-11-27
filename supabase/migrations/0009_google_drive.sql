-- Google Drive as a storage target, and external file ids for providers whose
-- files are not addressed by a bucket key.

alter type public.storage_provider add value if not exists 'google_drive';

-- Drive folder ids are not lowercase bucket names. The app validates S3 bucket
-- names itself; the database only rejects empty or oversized values.
alter table public.storage_targets drop constraint if exists storage_targets_bucket_check;
alter table public.storage_targets add constraint storage_targets_bucket_check check (bucket ~ '^[A-Za-z0-9_-]{3,128}$');

alter table public.media_assets add column if not exists external_id text;
create index if not exists media_assets_external_idx on public.media_assets (external_id);
