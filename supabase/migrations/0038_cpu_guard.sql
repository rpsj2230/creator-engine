-- The CPU guard: keeps the app inside Vercel's monthly computing allowance,
-- so the app is never paused (src/lib/cpu-guard-core.ts explains it).
--
-- Vercel's free plan gives about four hours of Fluid Active CPU a month for
-- all of an account's projects together; at 100% Vercel pauses the whole
-- project, pages included. The app now counts the CPU time it uses into this
-- monthly total, and the database timer steps down long before the limit:
--
--   60%  an alert to the owner; nothing changes yet
--   70%  slow mode: the worker is called every two hours, the dispatcher
--        every three, the evergreen writer not at all
--   80%  the timer stops calling the app, except the publisher for a post
--        that GitHub has not sent 20 minutes after its time
--   95%  the same; the app's own routes refuse the video worker too
--
-- A new month starts again at zero, by itself. The owner can tell the guard
-- what Vercel's Usage page shows, and when the month resets (GitHub: Actions
-- → vercel-usage → Run workflow); the guard then uses whichever figure is
-- higher. Until the reset moment is known, months follow the calendar (UTC).
--
-- Run once in Supabase → SQL Editor. Safe to run again.

-- One row of settings: the month's allowance and a moment the month resets.
create table if not exists public.cpu_guard (
  id boolean primary key default true check (id),
  allowance_ms bigint not null default 14400000 check (allowance_ms > 0),
  cycle_anchor timestamptz,
  updated_at timestamptz not null default now()
);

-- One row a month: what the app measured, and the owner's reading of Vercel's figure.
create table if not exists public.cpu_usage (
  cycle_end timestamptz primary key,
  cycle_start timestamptz not null,
  measured_ms bigint not null default 0 check (measured_ms >= 0),
  reading_ms bigint check (reading_ms >= 0),
  reading_measured_ms bigint,
  reading_at timestamptz,
  alerted_stage smallint not null default 0,
  updated_at timestamptz not null default now()
);

-- Only the server (service role) reads and writes these.
alter table public.cpu_guard enable row level security;
alter table public.cpu_usage enable row level security;
revoke all on table public.cpu_guard from anon, authenticated;
revoke all on table public.cpu_usage from anon, authenticated;

-- The month that holds a moment: from the reset before it to the next. The
-- reset falls on the anchor's day of the month (the month's last day when it
-- is shorter) at the anchor's time; without an anchor, on the 1st at 00:00 UTC.
create or replace function private.cpu_reset_in(p_month timestamp, p_anchor timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (
    date_trunc('month', p_month)
    + make_interval(days => least(
        extract(day from (p_anchor at time zone 'UTC'))::int,
        extract(day from (date_trunc('month', p_month) + interval '1 month' - interval '1 day'))::int
      ) - 1)
    + ((p_anchor at time zone 'UTC')::time - time '00:00')
  ) at time zone 'UTC'
$$;

create or replace function private.cpu_cycle(p_at timestamptz)
returns table (cycle_start timestamptz, cycle_end timestamptz)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_anchor timestamptz;
  v_month timestamp;
  v_this timestamptz;
begin
  select g.cycle_anchor into v_anchor from public.cpu_guard g where g.id;
  v_anchor := coalesce(v_anchor, timestamptz '2000-01-01 00:00:00+00');
  v_month := date_trunc('month', p_at at time zone 'UTC');
  v_this := private.cpu_reset_in(v_month, v_anchor);
  if p_at < v_this then
    cycle_start := private.cpu_reset_in(v_month - interval '1 month', v_anchor);
    cycle_end := v_this;
  else
    cycle_start := v_this;
    cycle_end := private.cpu_reset_in(v_month + interval '1 month', v_anchor);
  end if;
  return next;
end $$;

-- The same stages as cpu-guard-core.ts (CPU_THRESHOLDS).
create or replace function private.cpu_stage_of(p_used bigint, p_allowance bigint)
returns int
language sql
immutable
set search_path = ''
as $$
  select case
    when p_allowance is null or p_allowance <= 0 or p_used is null then 0
    when p_used >= p_allowance * 0.95 then 4
    when p_used >= p_allowance * 0.80 then 3
    when p_used >= p_allowance * 0.70 then 2
    when p_used >= p_allowance * 0.60 then 1
    else 0
  end
$$;

-- Where the month stands. The use is what the app measured, or the owner's
-- reading of Vercel's figure plus what was measured since, whichever is higher.
create or replace function public.cpu_guard_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as (select * from private.cpu_cycle(now())),
  s as (select coalesce((select g.allowance_ms from public.cpu_guard g where g.id), 14400000)::bigint as allowance_ms),
  u as (
    select c.cycle_start, c.cycle_end, coalesce(r.measured_ms, 0) as measured_ms, r.reading_ms, r.reading_measured_ms, r.reading_at, coalesce(r.alerted_stage, 0) as alerted_stage
    from c left join public.cpu_usage r on r.cycle_end = c.cycle_end
  ),
  e as (
    select u.*, greatest(u.measured_ms, coalesce(u.reading_ms + greatest(0, u.measured_ms - coalesce(u.reading_measured_ms, 0)), 0))::bigint as used_ms
    from u
  )
  select jsonb_build_object(
    'stage', private.cpu_stage_of(e.used_ms, s.allowance_ms),
    'used_ms', e.used_ms,
    'allowance_ms', s.allowance_ms,
    'measured_ms', e.measured_ms,
    'reading_ms', e.reading_ms,
    'reading_at', e.reading_at,
    'cycle_start', e.cycle_start,
    'cycle_end', e.cycle_end,
    'alerted_stage', e.alerted_stage
  )
  from e cross join s
$$;

-- An app instance adds the CPU time it used since its last report (at most an
-- hour at once) and gets the month's state back.
create or replace function public.add_cpu_usage(p_ms integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  if p_ms is null or p_ms < 0 or p_ms > 3600000 then
    raise exception 'p_ms must be between 0 and 3600000';
  end if;
  select c.cycle_start, c.cycle_end into v_start, v_end from private.cpu_cycle(now()) c;
  insert into public.cpu_usage as u (cycle_end, cycle_start, measured_ms)
  values (v_end, v_start, p_ms)
  on conflict (cycle_end) do update set measured_ms = u.measured_ms + excluded.measured_ms, updated_at = now();
  return public.cpu_guard_state();
end $$;

-- True for the one caller that may alert the owner about a stage this month.
create or replace function public.claim_cpu_alert(p_stage integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end timestamptz;
  v_rows int;
begin
  select c.cycle_end into v_end from private.cpu_cycle(now()) c;
  update public.cpu_usage set alerted_stage = p_stage, updated_at = now()
  where cycle_end = v_end and alerted_stage < p_stage and p_stage between 1 and 4;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end $$;

-- The owner's reading of Vercel's Usage page (any of the three may be left
-- out): the month's use so far, when the month resets, and the allowance.
create or replace function public.set_cpu_reading(p_used_ms bigint default null, p_cycle_end timestamptz default null, p_allowance_ms bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_end timestamptz;
  v_start timestamptz;
  v_end timestamptz;
  v_moved bigint;
begin
  if p_used_ms is not null and (p_used_ms < 0 or p_used_ms > 3600000000) then
    raise exception 'The use must be between 0 and 1,000 hours';
  end if;
  if p_allowance_ms is not null and (p_allowance_ms < 60000 or p_allowance_ms > 3600000000) then
    raise exception 'The allowance must be between 1 minute and 1,000 hours';
  end if;
  if p_cycle_end is not null and (p_cycle_end <= now() or p_cycle_end > now() + interval '32 days') then
    raise exception 'The reset must be in the next 32 days';
  end if;
  insert into public.cpu_guard (id) values (true) on conflict (id) do nothing;
  select c.cycle_end into v_old_end from private.cpu_cycle(now()) c;
  if p_allowance_ms is not null then
    update public.cpu_guard set allowance_ms = p_allowance_ms, updated_at = now() where id;
  end if;
  if p_cycle_end is not null then
    update public.cpu_guard set cycle_anchor = p_cycle_end, updated_at = now() where id;
    select c.cycle_start, c.cycle_end into v_start, v_end from private.cpu_cycle(now()) c;
    -- This month's record moves to the corrected month.
    if v_end <> v_old_end then
      if not exists (select 1 from public.cpu_usage where cycle_end = v_end) then
        update public.cpu_usage set cycle_end = v_end, cycle_start = v_start, updated_at = now() where cycle_end = v_old_end;
      else
        delete from public.cpu_usage where cycle_end = v_old_end returning measured_ms into v_moved;
        update public.cpu_usage set measured_ms = measured_ms + coalesce(v_moved, 0), updated_at = now() where cycle_end = v_end;
      end if;
    end if;
  end if;
  if p_used_ms is not null then
    select c.cycle_start, c.cycle_end into v_start, v_end from private.cpu_cycle(now()) c;
    insert into public.cpu_usage as u (cycle_end, cycle_start, reading_ms, reading_measured_ms, reading_at)
    values (v_end, v_start, p_used_ms, 0, now())
    on conflict (cycle_end) do update set reading_ms = excluded.reading_ms, reading_measured_ms = u.measured_ms, reading_at = now(), updated_at = now();
  end if;
  return public.cpu_guard_state();
end $$;

revoke all on function public.cpu_guard_state() from public, anon, authenticated;
revoke all on function public.add_cpu_usage(integer) from public, anon, authenticated;
revoke all on function public.claim_cpu_alert(integer) from public, anon, authenticated;
revoke all on function public.set_cpu_reading(bigint, timestamptz, bigint) from public, anon, authenticated;
grant execute on function public.cpu_guard_state() to service_role;
grant execute on function public.add_cpu_usage(integer) to service_role;
grant execute on function public.claim_cpu_alert(integer) to service_role;
grant execute on function public.set_cpu_reading(bigint, timestamptz, bigint) to service_role;
revoke all on function private.cpu_reset_in(timestamp, timestamptz) from public, anon, authenticated;
revoke all on function private.cpu_cycle(timestamptz) from public, anon, authenticated;
revoke all on function private.cpu_stage_of(bigint, bigint) from public, anon, authenticated;

-- Whether the timer may call one of the app's routes at this stage.
create or replace function private.cpu_may_call(p_path text, p_stage int, p_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
    when p_stage <= 1 then true
    when p_stage = 2 then case p_path
      when '/api/cron/worker' then extract(hour from (p_at at time zone 'UTC'))::int % 2 = 0 and extract(minute from (p_at at time zone 'UTC'))::int < 10
      when '/api/cron/dispatch' then extract(hour from (p_at at time zone 'UTC'))::int % 3 = 0
      when '/api/cron/evergreen' then false
      else true
    end
    else p_path = '/api/cron/publish' and exists (
      select 1 from public.publish_jobs j
      where j.status = 'queued' and j.scheduled_at <= p_at - interval '20 minutes'
    )
  end
$$;

revoke all on function private.cpu_may_call(text, int, timestamptz) from public, anon, authenticated;

-- The timer's call to the app (migration 0026), now asking the guard first.
-- The check runs in the database, so a call not made costs Vercel nothing.
create or replace function private.call_app(p_path text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_stage int;
  v_allowed boolean;
begin
  if p_path !~ '^/api/cron/[a-z-]+$' then
    raise exception 'Only /api/cron/ routes can be called';
  end if;
  -- A fault in the guard never stops the timer: it then calls as before.
  begin
    v_stage := coalesce((public.cpu_guard_state() ->> 'stage')::int, 0);
    v_allowed := private.cpu_may_call(p_path, v_stage, now());
  exception when others then
    v_allowed := true;
  end;
  if not v_allowed then
    return null;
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

insert into public.cpu_guard (id) values (true) on conflict (id) do nothing;

notify pgrst, 'reload schema';
