-- Supabase starts the GitHub publisher (.github/workflows/publish-direct.yml)
-- the moment a post is due. GitHub's own schedule is not reliable enough for
-- posting times (it can run hours late or not at all); the database timer is
-- on time. Used while the app on Vercel is paused, and as a standing backup.
--
-- Run once in Supabase → SQL Editor, then store the repository and a GitHub
-- token (fine-grained, this repository only, permission "Actions: Read and
-- write") with:
--
--   select private.set_github_publisher('owner/repository', 'github_pat_…');
--
-- Without them nothing is called. Safe to run again.

create or replace function private.set_github_publisher(p_repo text, p_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_repo !~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' then
    raise exception 'The repository must look like owner/name';
  end if;
  if length(trim(p_token)) < 20 then
    raise exception 'The token looks too short';
  end if;
  select id into v_id from vault.secrets where name = 'github_publisher_repo' limit 1;
  if v_id is null then
    perform vault.create_secret(trim(p_repo), 'github_publisher_repo', 'Social Media: the repository whose publisher the timer starts');
  else
    perform vault.update_secret(v_id, trim(p_repo));
  end if;
  select id into v_id from vault.secrets where name = 'github_publisher_token' limit 1;
  if v_id is null then
    perform vault.create_secret(trim(p_token), 'github_publisher_token', 'Social Media: GitHub token that may start the publisher workflow');
  else
    perform vault.update_secret(v_id, trim(p_token));
  end if;
  return 'Saved. The timer starts the GitHub publisher whenever a post is due.';
end $$;

revoke all on function private.set_github_publisher(text, text) from public, anon, authenticated;

create or replace function private.start_github_publisher()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_repo text;
  v_token text;
begin
  select decrypted_secret into v_repo from vault.decrypted_secrets where name = 'github_publisher_repo' limit 1;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'github_publisher_token' limit 1;
  if v_repo is null or v_token is null then
    return null;
  end if;
  return net.http_post(
    url := 'https://api.github.com/repos/' || v_repo || '/actions/workflows/publish-direct.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'social-media-timer',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 10000
  );
end $$;

revoke all on function private.start_github_publisher() from public, anon, authenticated;

-- Every five minutes: start the publisher only when a post (or an Instagram
-- Story part) is due. A run already waiting is not doubled (the workflow
-- allows one at a time), and each post is claimed before it is sent.
select cron.schedule(
  'creator-engine-github-publisher',
  '*/5 * * * *',
  $job$
  select private.start_github_publisher()
  where exists (
          select 1 from public.publish_jobs
          where status = 'queued' and scheduled_at <= now()
        )
     or exists (
          select 1 from public.audit_logs p
          where p.action = 'social.instagram_story_pending' and p.created_at > now() - interval '6 hours'
            and not exists (
              select 1 from public.audit_logs d
              where d.action = 'social.instagram_story_done' and d.entity_id = p.entity_id and d.created_at >= p.created_at
            )
        )
  $job$
);
