-- Per-agent model routing: an ordered list of models (across any provider) an
-- agent tries, in order, falling through on failure or used-up quota.

create table public.agent_routes (
  brand_id uuid not null references public.brands (id) on delete cascade,
  agent_key text not null,
  model_id uuid not null references public.ai_models (id) on delete cascade,
  position integer not null,
  created_at timestamptz not null default now(),
  primary key (brand_id, agent_key, model_id)
);
create index agent_routes_lookup_idx on public.agent_routes (brand_id, agent_key, position);

alter table public.agent_routes enable row level security;
create policy agent_routes_select on public.agent_routes for select to authenticated using (private.is_brand_member(brand_id));
create policy agent_routes_insert on public.agent_routes for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy agent_routes_update on public.agent_routes for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy agent_routes_delete on public.agent_routes for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.agent_routes from anon;
