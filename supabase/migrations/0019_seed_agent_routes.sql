-- One-time data seed: fill per-agent model routing so no agent starts with an
-- empty box. For every brand, each agent is pinned to that brand owner's enabled
-- STRONG models — from providers that have an API key saved — in the exact order
-- the automatic router would try them (provider priority, then model priority),
-- capped at 10 (a default plus up to nine fallbacks).
--
-- Safe and idempotent: it only fills an agent that has NO route yet, so any
-- routing hand-tuned in the app afterwards is never touched. Re-run it any time
-- (e.g. after enabling more models) to fill agents that are still empty.
--
-- Requires 0018_agent_routes. After running, open AI Gateway → Agent team to
-- reorder or trim any agent's chain.

with owner_models as (
  select
    b.id              as brand_id,
    m.id              as model_id,
    p.priority        as provider_priority,
    p.name            as provider_name,
    m.priority        as model_priority,
    m.model_id        as model_label
  from public.brands b
  join public.ai_providers p
    on p.owner_id = b.created_by
   and p.enabled
   and p.secret_id is not null
  join public.ai_models m
    on m.provider_id = p.id
   and m.enabled
   and m.tier = 'strong'
),
agent_keys as (
  select distinct key from public.ai_agents where brand_id is null
),
ranked as (
  select
    om.brand_id,
    ak.key as agent_key,
    om.model_id,
    (row_number() over (
       partition by om.brand_id, ak.key
       order by om.provider_priority asc, om.provider_name asc,
                om.model_priority asc, om.model_label asc
     ) - 1) as position
  from owner_models om
  cross join agent_keys ak
)
insert into public.agent_routes (brand_id, agent_key, model_id, position)
select r.brand_id, r.agent_key, r.model_id, r.position
from ranked r
where r.position < 10
  and not exists (
    select 1 from public.agent_routes ex
    where ex.brand_id = r.brand_id and ex.agent_key = r.agent_key
  )
on conflict do nothing;
