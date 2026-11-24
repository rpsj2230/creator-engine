-- A dependable timer for the background work.
--
-- The workers were started only by GitHub's scheduler, which on this repository
-- fires every few hours rather than every few minutes. This makes the database
-- itself the clock: every ten minutes it calls the app's own background routes
-- (writing and reviewing, publishing, and a check that starts the video worker
-- when something is waiting). GitHub's schedule stays as a backup.
--
-- The calls need the app's address and the worker password. They are kept in
-- the encrypted Vault under the names 'app_url' and 'cron_secret', and are set
-- with a separate one-off statement (see the setup checklist) so the password
-- is never written in a migration file. Until both exist, the timer does nothing.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Calls one of the app's routes with the worker password. Only paths under
-- /api/cron/ are allowed, and nothing happens until both secrets are stored.
create or replace function private.call_app(p_path text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if p_path !~ '^/api/cron/[a-z-]+$' then
    raise exception 'Only /api/cron/ routes can be called';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1;
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    return null;
  end if;
  return net.http_get(
    url := rtrim(v_url, '/') || p_path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  );
end $$;

revoke all on function private.call_app(text) from public, anon, authenticated;

-- Stores or replaces the two values the timer needs. Run it once from the SQL
-- editor: select private.set_timer_secrets('https://your-app', 'the password');
create or replace function private.set_timer_secrets(p_app_url text, p_cron_secret text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_app_url !~ '^https://[a-z0-9.-]+(/.*)?$' then
    raise exception 'The app address must start with https://';
  end if;
  if length(trim(p_cron_secret)) < 20 then
    raise exception 'The password looks too short';
  end if;
  select id into v_id from vault.secrets where name = 'app_url' limit 1;
  if v_id is null then
    perform vault.create_secret(rtrim(trim(p_app_url), '/'), 'app_url', 'Creator Engine: the app address the database timer calls');
  else
    perform vault.update_secret(v_id, rtrim(trim(p_app_url), '/'));
  end if;
  select id into v_id from vault.secrets where name = 'cron_secret' limit 1;
  if v_id is null then
    perform vault.create_secret(trim(p_cron_secret), 'cron_secret', 'Creator Engine: the worker password (same as CRON_SECRET)');
  else
    perform vault.update_secret(v_id, trim(p_cron_secret));
  end if;
  return 'Saved. The timer starts calling the app within ten minutes.';
end $$;

revoke all on function private.set_timer_secrets(text, text) from public, anon, authenticated;

-- The schedule (times are UTC). Scheduling a name again replaces that job, so
-- this file is safe to run more than once.
select cron.schedule('creator-engine-worker', '*/10 * * * *', $job$select private.call_app('/api/cron/worker')$job$);
select cron.schedule('creator-engine-publish', '3-59/10 * * * *', $job$select private.call_app('/api/cron/publish')$job$);
select cron.schedule('creator-engine-dispatch', '6-59/10 * * * *', $job$select private.call_app('/api/cron/dispatch')$job$);
select cron.schedule('creator-engine-evergreen', '17 5 * * 1,4', $job$select private.call_app('/api/cron/evergreen')$job$);

-- pg_net keeps a row for every reply; clear old ones daily so they do not pile up.
select cron.schedule('creator-engine-tidy', '41 3 * * *', $job$delete from net._http_response where created < now() - interval '2 days'$job$);
