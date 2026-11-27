-- LinkedIn as a channel: posts go to the owner's own LinkedIn profile.
-- The two tables that name a platform accept 'linkedin' as well, and each
-- publish job keeps the published post's address and the moment it went out,
-- so a post's page can link to it on every channel. Safe to run more than once.

alter table public.social_connections drop constraint if exists social_connections_platform_check;
alter table public.social_connections
  add constraint social_connections_platform_check check (platform in ('youtube', 'facebook', 'instagram', 'linkedin'));

alter table public.publish_jobs drop constraint if exists publish_jobs_platform_check;
alter table public.publish_jobs
  add constraint publish_jobs_platform_check check (platform in ('youtube', 'facebook', 'instagram', 'linkedin'));

alter table public.publish_jobs add column if not exists post_url text;
alter table public.publish_jobs add column if not exists published_at timestamptz;
