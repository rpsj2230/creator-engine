-- The database timer wakes the app only when there is something to do.
--
-- Vercel's free plan allows about four hours of computing a month for all of
-- the owner's apps together (about eight minutes a day). Until now the timer
-- called three of the app's routes every ten minutes (432 calls a day), most
-- of them with nothing to do. From now on the database checks first:
--
--   worker    when a post's writing is due, and every half hour for upkeep
--             (the app then runs each piece of upkeep only at its own interval)
--   publish   when a post is due to go out, when Instagram Story parts are
--             still waiting (not yet posted), and once every three hours (results and sign-in checks)
--   dispatch  once an hour, as a safety net (videos are started the moment
--             they are queued; this only catches one that was missed)
--
-- Run once in Supabase → SQL Editor. Safe to run again: each job keeps its name
-- and is replaced.

select cron.schedule(
  'creator-engine-worker',
  '*/10 * * * *',
  $job$
  select private.call_app('/api/cron/worker')
  where exists (
          select 1 from public.generation_jobs
          where status in ('queued', 'waiting') and next_attempt_at <= now()
        )
     or extract(minute from now())::int % 30 < 10
  $job$
);

select cron.schedule(
  'creator-engine-publish',
  '3-59/10 * * * *',
  $job$
  select private.call_app('/api/cron/publish')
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
     or (extract(hour from now())::int % 3 = 0 and extract(minute from now())::int < 10)
  $job$
);

select cron.schedule('creator-engine-dispatch', '6 * * * *', $job$select private.call_app('/api/cron/dispatch')$job$);
