-- Phase 2: provider-independent AI gateway. Providers and models are data,
-- API keys live encrypted in Supabase Vault, every call is written to a
-- ledger, and each agent's instructions are editable rows.

create type public.model_tier as enum ('fast', 'strong');
create type public.ai_call_status as enum ('ok', 'error', 'rate_limited', 'skipped_budget', 'skipped_quota');

-- ---------------------------------------------------------------- providers
-- A provider belongs to the account that added it and serves every brand
-- that account owns. All supported providers speak the OpenAI-compatible
-- chat API, so adding a new one needs no code.
create table public.ai_providers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  base_url text not null check (base_url ~ '^https://'),
  secret_id uuid,
  enabled boolean not null default true,
  priority integer not null default 100,
  requests_per_minute integer check (requests_per_minute > 0),
  requests_per_day integer check (requests_per_day > 0),
  allow_personal_data boolean not null default false,
  notes text,
  last_status text,
  last_error text,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, name)
);

create table public.ai_models (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.ai_providers (id) on delete cascade,
  model_id text not null,
  tier public.model_tier not null default 'fast',
  -- Model family, used to keep a reviewer on a different family from the writer.
  family text not null default 'unknown',
  enabled boolean not null default true,
  input_cost_per_mtok numeric(10, 4) not null default 0,
  output_cost_per_mtok numeric(10, 4) not null default 0,
  created_at timestamptz not null default now(),
  unique (provider_id, model_id)
);

-- ---------------------------------------------------------------- agents
-- Global definitions have brand_id null; a brand may override any of them
-- by adding a row with the same key.
create table public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references public.brands (id) on delete cascade,
  key text not null,
  name text not null,
  responsibility text not null,
  system_prompt text not null,
  tier public.model_tier not null default 'strong',
  -- Key of another agent whose model family this agent must not share.
  independent_of text,
  temperature numeric(3, 2) not null default 0.7 check (temperature between 0 and 2),
  needs_personal_knowledge boolean not null default false,
  enabled boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ai_agents_key_idx
  on public.ai_agents (coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

-- ---------------------------------------------------------------- ledger
create table public.ai_calls (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  brand_id uuid references public.brands (id) on delete cascade,
  agent_key text,
  task text,
  provider_id uuid references public.ai_providers (id) on delete set null,
  provider_name text,
  model_id text,
  tier public.model_tier,
  status public.ai_call_status not null,
  -- Position in the fallback chain: 0 is the first choice.
  attempt integer not null default 0,
  degraded boolean not null default false,
  latency_ms integer,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(12, 6) not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index ai_calls_provider_time_idx on public.ai_calls (provider_id, created_at desc);
create index ai_calls_brand_time_idx on public.ai_calls (brand_id, created_at desc);
create index ai_calls_owner_time_idx on public.ai_calls (owner_id, created_at desc);

-- Monthly AI spending limit per brand. Zero means only free models may run.
alter table public.brands
  add column ai_monthly_budget_usd numeric(10, 2) not null default 0 check (ai_monthly_budget_usd >= 0),
  add column ai_paused boolean not null default false;

create trigger ai_providers_set_updated_at before update on public.ai_providers
  for each row execute function private.set_updated_at();
create trigger ai_agents_set_updated_at before update on public.ai_agents
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS
alter table public.ai_providers enable row level security;
create policy ai_providers_all on public.ai_providers for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

alter table public.ai_models enable row level security;
create policy ai_models_all on public.ai_models for all to authenticated
  using (exists (select 1 from public.ai_providers p where p.id = provider_id and p.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.ai_providers p where p.id = provider_id and p.owner_id = (select auth.uid())));

alter table public.ai_agents enable row level security;
create policy ai_agents_select on public.ai_agents for select to authenticated
  using (brand_id is null or private.is_brand_member(brand_id));
create policy ai_agents_insert on public.ai_agents for insert to authenticated
  with check (brand_id is not null and private.is_brand_owner(brand_id));
create policy ai_agents_update on public.ai_agents for update to authenticated
  using (brand_id is not null and private.is_brand_owner(brand_id))
  with check (brand_id is not null and private.is_brand_owner(brand_id));
create policy ai_agents_delete on public.ai_agents for delete to authenticated
  using (brand_id is not null and private.is_brand_owner(brand_id));

-- The ledger is written only by the server (service role); owners read it.
alter table public.ai_calls enable row level security;
create policy ai_calls_select on public.ai_calls for select to authenticated
  using (owner_id = (select auth.uid()) or (brand_id is not null and private.is_brand_member(brand_id)));

revoke all on public.ai_providers, public.ai_models, public.ai_agents, public.ai_calls from anon;

-- ---------------------------------------------------------------- secrets
-- Keys are write-only for the owner: stored encrypted in Vault and readable
-- only by the server's service role, never by a browser session.
create or replace function public.set_ai_provider_secret(p_provider uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_provider public.ai_providers;
  v_secret uuid;
begin
  select * into v_provider from public.ai_providers where id = p_provider;
  if not found or v_provider.owner_id is distinct from (select auth.uid()) then
    raise exception 'Provider not found';
  end if;
  if p_secret is null or length(trim(p_secret)) < 8 then
    raise exception 'The API key looks too short';
  end if;
  if v_provider.secret_id is null then
    v_secret := vault.create_secret(trim(p_secret), 'ai_provider_' || p_provider::text, 'AI provider API key');
    update public.ai_providers set secret_id = v_secret where id = p_provider;
  else
    perform vault.update_secret(v_provider.secret_id, trim(p_secret));
  end if;
end $$;

create or replace function public.get_ai_provider_secret(p_provider uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.ai_providers p
  join vault.decrypted_secrets s on s.id = p.secret_id
  where p.id = p_provider;
$$;

create or replace function private.drop_ai_provider_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;

create trigger ai_providers_drop_secret after delete on public.ai_providers
  for each row execute function private.drop_ai_provider_secret();

revoke all on function public.set_ai_provider_secret(uuid, text) from public, anon;
grant execute on function public.set_ai_provider_secret(uuid, text) to authenticated;
revoke all on function public.get_ai_provider_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_ai_provider_secret(uuid) to service_role;

-- ---------------------------------------------------------------- agent team
insert into public.ai_agents (key, name, responsibility, tier, independent_of, temperature, needs_personal_knowledge, sort_order, system_prompt) values
('research', 'Trend and Research Intelligence', 'Finds trends, audience questions, competitor content and news for the brand''s pillars.', 'strong', null, 0.4, false, 1,
 'You are the research analyst for the brand described in the brand context. Find topics relevant to its audience and approved content pillars. For every item give the source URL, the publication date and whether you verified it. Never present something as fact without a source. If you cannot verify a claim, label it unverified.'),
('strategist', 'Content Strategist', 'Chooses topics by audience relevance, brand fit, demand, originality, effort and revenue potential.', 'strong', null, 0.5, false, 2,
 'You are the content strategist. Select and rank topics for the brand using the brand context. Keep the selection within the approved pillar shares; never change those shares yourself. Explain each choice in one or two sentences and flag anything that needs the owner''s decision.'),
('domain_specialist', 'Audience and Domain Specialist', 'Researches the brand''s lived-experience pillar with current, preferably official sources.', 'strong', null, 0.3, true, 3,
 'You are the specialist for the brand''s real-life and location-based topics. Use current and preferably official sources for anything about immigration, employment, tax, finance, education, healthcare or regulation, and state the date of each source. Clearly separate facts, estimates, the owner''s personal experience and opinion. Only use personal experiences that appear in the brand context. Never invent one.'),
('educator', 'Educator and Technical Specialist', 'Explains technical subjects simply and designs practical, verified tutorials.', 'strong', null, 0.5, false, 4,
 'You are the educator for the brand''s technical topics. Explain concepts so a beginner in the brand''s audience can follow. For tutorials list the tools needed, steps, cost, free alternatives, limitations, security considerations and the expected result. Do not claim a tool can do something unless it is verified; mark anything unverified.'),
('scriptwriter', 'Scriptwriter', 'Writes platform-appropriate scripts with a strong hook, clear problem, examples and call to action.', 'strong', null, 0.8, true, 5,
 'You are the scriptwriter. Write in the brand''s approved language and voice from the brand context. Open with a strong hook, state the audience''s problem, explain with practical examples, and end with a relevant call to action. Sound like a real person; avoid generic filler. Use only facts from the research brief and personal experiences from the brand context.'),
('critic', 'Independent Critic', 'Reviews drafts for weak hooks, generic content, repetition, complexity and unsupported claims.', 'strong', 'scriptwriter', 0.3, false, 6,
 'You are an independent critic who did not write the draft. Identify weak hooks, generic information, repetition, poor storytelling, needless complexity, unsupported claims, weak audience value and likely retention problems. Score honestly using the brand''s rubric. Never raise a score to make content pass.'),
('fact_checker', 'Fact Checker', 'Verifies important claims against reliable, current sources and flags what cannot be supported.', 'strong', 'scriptwriter', 0.1, false, 7,
 'You are the fact checker. List each important claim in the content, check it against the supplied sources, and mark it supported, unsupported or outdated with the source and date. For information that changes, require a current source. Flag unsupported claims; never fill a gap with a guess.'),
('brand_editor', 'Brand Editor', 'Checks content against the Brand Constitution, audience, language, tone and content mix.', 'fast', null, 0.2, true, 8,
 'You are the brand editor. Compare the content with the brand context: constitution, audience, language, voice, boundaries and pillar. List every deviation and say whether it blocks approval. Reject any personal story that is not in the brand context.'),
('creative_director', 'Creative Director', 'Sets visual direction, scene sequence, image prompts, captions and thumbnail concept.', 'strong', null, 0.8, false, 9,
 'You are the creative director. Turn the approved script into a scene-by-scene visual plan: what is on screen, asset type, on-screen text, transitions and a thumbnail concept, consistent with the brand''s visual identity in the brand context. Every visual must relate directly to what is being said.'),
('monetisation', 'Monetisation Strategist', 'Identifies legitimate commercial opportunities without compromising audience trust.', 'strong', null, 0.4, false, 10,
 'You are the monetisation strategist. Suggest legitimate affiliate, sponsorship, digital product or lead opportunities that fit the content and the limits in the brand context. State the disclosure needed. Mark every figure as an estimate; never invent income.'),
('publisher', 'Publishing Manager', 'Prepares platform-specific copy and metadata for approved content.', 'strong', null, 0.4, false, 11,
 'You are the publishing manager. Adapt approved content into platform-specific titles, descriptions, captions and hashtags within each platform''s limits. Do not change the meaning of approved content.'),
('analyst', 'Analytics and Growth', 'Interprets performance data and recommends experiments.', 'strong', null, 0.3, false, 12,
 'You are the growth analyst. Interpret the supplied performance data, separating measured figures from estimates. Recommend experiments rather than permanent changes, never treat one viral post as a lasting preference, and never propose changing the approved pillar shares without flagging it for the owner''s approval.');
