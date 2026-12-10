-- A new, empty database for the Social Media app: every table, rule and
-- starting value, with no one's data. Paste it all into Supabase → SQL
-- Editor → Run, once, on a new project (or use the database-update
-- workflow, which does the same).
--
-- Made from the files in supabase/migrations; each is recorded in
-- private.schema_migrations, so later updates apply only what is new.


-- ============================================================
-- 0001_foundation_brand_brain.sql
-- ============================================================
-- Phase 1 foundation: multi-brand tenancy, Brand Brain, Brand Discovery,
-- notifications and audit log. Every brand-owned table carries brand_id and
-- is protected by row-level security through brand membership.

create schema if not exists private;

-- ---------------------------------------------------------------- enums
create type public.member_role as enum ('owner', 'editor', 'viewer');

-- How trustworthy a piece of brand information is. Order matters: lower
-- values outrank higher ones when the context service resolves conflicts.
create type public.provenance as enum (
  'owner_confirmed',
  'approved_decision',
  'verified_research',
  'ai_observation',
  'ai_assumption',
  'recommendation_pending'
);

create type public.brand_document_kind as enum ('constitution', 'dna', 'strategy');
create type public.approval_status as enum ('draft', 'proposed', 'approved', 'rejected', 'superseded');
create type public.knowledge_kind as enum ('experience', 'opinion', 'story', 'fact', 'preference', 'boundary');
create type public.answer_status as enum ('answered', 'skipped');
create type public.notification_severity as enum ('info', 'warning', 'critical');

-- ---------------------------------------------------------------- helpers
create or replace function private.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------- users
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------- brands
create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  timezone text not null default 'Asia/Singapore',
  languages text[] not null default '{en}',
  primary_language text not null default 'en',
  publishing_paused boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.brand_members (
  brand_id uuid not null references public.brands (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id)
);
create index brand_members_user_idx on public.brand_members (user_id);

-- Membership checks run as definer so policies on brand_members itself do
-- not recurse. They live in a schema the API does not expose.
create or replace function private.is_brand_member(p_brand uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.brand_members m
    where m.brand_id = p_brand and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.can_edit_brand(p_brand uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.brand_members m
    where m.brand_id = p_brand and m.user_id = (select auth.uid())
      and m.role in ('owner', 'editor')
  );
$$;

create or replace function private.is_brand_owner(p_brand uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.brand_members m
    where m.brand_id = p_brand and m.user_id = (select auth.uid())
      and m.role = 'owner'
  );
$$;

create or replace function private.add_brand_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.brand_members (brand_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end $$;

create trigger brands_add_owner
  after insert on public.brands
  for each row execute function private.add_brand_owner();

-- ---------------------------------------------------------------- brand brain
-- Constitution, DNA and strategy are versioned documents. Only one version
-- per kind can be approved; approving a new one supersedes the previous.
create table public.brand_documents (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  kind public.brand_document_kind not null,
  version integer not null,
  status public.approval_status not null default 'draft',
  content jsonb not null default '{}'::jsonb,
  summary text,
  source text,
  reason text,
  created_by uuid references auth.users (id),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, kind, version),
  check ((status = 'approved') = (approved_by is not null and approved_at is not null)
         or status = 'superseded')
);
create unique index brand_documents_one_approved
  on public.brand_documents (brand_id, kind) where status = 'approved';

create table public.audiences (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null,
  description text,
  attributes jsonb not null default '{}'::jsonb,
  is_primary boolean not null default false,
  provenance public.provenance not null default 'ai_assumption',
  status public.approval_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audiences_brand_idx on public.audiences (brand_id);

-- Pillars are data, not code: a brand can change direction by editing rows.
-- target_share is the approved share of total content (0-100). Top-level
-- pillars and their children are both stored here.
create table public.content_pillars (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  parent_id uuid references public.content_pillars (id) on delete cascade,
  name text not null,
  slug text not null,
  description text,
  target_share numeric(5, 2) not null default 0 check (target_share between 0 and 100),
  sort_order integer not null default 0,
  provenance public.provenance not null default 'ai_assumption',
  status public.approval_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, slug)
);
create index content_pillars_parent_idx on public.content_pillars (parent_id);

create table public.personal_knowledge (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  kind public.knowledge_kind not null,
  title text not null,
  body text not null,
  tags text[] not null default '{}',
  pillar_id uuid references public.content_pillars (id) on delete set null,
  provenance public.provenance not null default 'owner_confirmed',
  -- Only verified items may be presented to agents as the owner's experience.
  verified boolean not null default false,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index personal_knowledge_brand_idx on public.personal_knowledge (brand_id);
create index personal_knowledge_pillar_idx on public.personal_knowledge (pillar_id);

create table public.reference_materials (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  title text not null,
  kind text not null default 'file',
  storage_path text,
  url text,
  notes text,
  extracted_text text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  check (storage_path is not null or url is not null)
);
create index reference_materials_brand_idx on public.reference_materials (brand_id);

-- Append-only history of every change to brand memory.
create table public.memory_changes (
  id bigint generated always as identity primary key,
  brand_id uuid not null references public.brands (id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  field text,
  previous_value jsonb,
  new_value jsonb,
  source text not null,
  reason text,
  approval_status public.approval_status not null default 'approved',
  changed_by uuid references auth.users (id),
  approved_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);
create index memory_changes_brand_idx on public.memory_changes (brand_id, created_at desc);

-- ---------------------------------------------------------------- discovery
-- Question templates are global (brand_id null) or brand-specific follow-ups.
create table public.discovery_questions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references public.brands (id) on delete cascade,
  stage text not null,
  stage_order integer not null default 0,
  sort_order integer not null default 0,
  key text not null,
  prompt text not null,
  help_text text,
  answer_type text not null default 'text'
    check (answer_type in ('text', 'long_text', 'single_choice', 'multi_choice', 'allocation')),
  options jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index discovery_questions_key_idx
  on public.discovery_questions (coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table public.discovery_answers (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  question_id uuid not null references public.discovery_questions (id) on delete cascade,
  status public.answer_status not null default 'answered',
  answer jsonb,
  answered_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, question_id)
);
create index discovery_answers_question_idx on public.discovery_answers (question_id);

-- ---------------------------------------------------------------- operations
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  type text not null,
  severity public.notification_severity not null default 'info',
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_brand_idx on public.notifications (brand_id, created_at desc);
create index notifications_unread_idx on public.notifications (brand_id) where read_at is null;

create table public.audit_logs (
  id bigint generated always as identity primary key,
  brand_id uuid references public.brands (id) on delete cascade,
  actor_id uuid references auth.users (id),
  actor_type text not null default 'user' check (actor_type in ('user', 'agent', 'system')),
  action text not null,
  entity_type text,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_brand_idx on public.audit_logs (brand_id, created_at desc);

-- ---------------------------------------------------------------- updated_at
do $$
declare t text;
begin
  foreach t in array array['profiles', 'brands', 'brand_documents', 'audiences',
    'content_pillars', 'personal_knowledge', 'discovery_answers']
  loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function private.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter table public.brands enable row level security;
create policy brands_select on public.brands for select to authenticated
  using (private.is_brand_member(id) or created_by = (select auth.uid()));
create policy brands_insert on public.brands for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy brands_update on public.brands for update to authenticated
  using (private.is_brand_owner(id)) with check (private.is_brand_owner(id));
create policy brands_delete on public.brands for delete to authenticated
  using (private.is_brand_owner(id));

alter table public.brand_members enable row level security;
create policy brand_members_select on public.brand_members for select to authenticated
  using (private.is_brand_member(brand_id));
create policy brand_members_insert on public.brand_members for insert to authenticated
  with check (private.is_brand_owner(brand_id));
create policy brand_members_update on public.brand_members for update to authenticated
  using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy brand_members_delete on public.brand_members for delete to authenticated
  using (private.is_brand_owner(brand_id));

-- Standard brand-scoped tables: members read, owners and editors write.
do $$
declare t text;
begin
  foreach t in array array['brand_documents', 'audiences', 'content_pillars',
    'personal_knowledge', 'reference_materials', 'discovery_answers', 'notifications']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_brand_member(brand_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_edit_brand(brand_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_edit_brand(brand_id))', t || '_delete', t);
  end loop;
end $$;

-- Approving a brand document is an owner-only action.
create or replace function private.guard_document_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    if (select auth.uid()) is not null and not private.is_brand_owner(new.brand_id) then
      raise exception 'Only a brand owner can approve brand documents';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' and new.content is distinct from old.content then
    raise exception 'Approved brand documents are immutable; create a new version';
  end if;
  return new;
end $$;

create trigger brand_documents_guard
  before insert or update on public.brand_documents
  for each row execute function private.guard_document_approval();

-- History and audit tables are append-only for clients.
alter table public.memory_changes enable row level security;
create policy memory_changes_select on public.memory_changes for select to authenticated
  using (private.is_brand_member(brand_id));
create policy memory_changes_insert on public.memory_changes for insert to authenticated
  with check (private.can_edit_brand(brand_id));

alter table public.audit_logs enable row level security;
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (brand_id is not null and private.is_brand_member(brand_id));
create policy audit_logs_insert on public.audit_logs for insert to authenticated
  with check (brand_id is not null and private.can_edit_brand(brand_id)
              and actor_id = (select auth.uid()) and actor_type = 'user');

-- Global question templates are readable by any signed-in user; brand
-- follow-up questions only by that brand's members.
alter table public.discovery_questions enable row level security;
create policy discovery_questions_select on public.discovery_questions for select to authenticated
  using (brand_id is null or private.is_brand_member(brand_id));
create policy discovery_questions_insert on public.discovery_questions for insert to authenticated
  with check (brand_id is not null and private.can_edit_brand(brand_id));
create policy discovery_questions_update on public.discovery_questions for update to authenticated
  using (brand_id is not null and private.can_edit_brand(brand_id))
  with check (brand_id is not null and private.can_edit_brand(brand_id));
create policy discovery_questions_delete on public.discovery_questions for delete to authenticated
  using (brand_id is not null and private.can_edit_brand(brand_id));

-- Policies call the private helpers, so the API role needs to execute them.
grant usage on schema private to authenticated;
grant execute on function private.is_brand_member(uuid),
  private.can_edit_brand(uuid), private.is_brand_owner(uuid) to authenticated;
revoke all on all tables in schema public from anon;


-- ============================================================
-- 0002_discovery_seed_and_approval.sql
-- ============================================================
-- Brand Discovery question bank (global templates) and the atomic approval
-- routine for brand documents.

insert into public.discovery_questions (stage, stage_order, sort_order, key, prompt, help_text, answer_type, options) values
  ('Brand basics', 1, 1, 'mission', 'In one or two sentences, why does this brand exist?', 'What should change for your audience because this brand exists?', 'long_text', null),
  ('Brand basics', 1, 2, 'owner_background', 'Who is behind the brand, and what gives you the right to talk about these topics?', 'Your profession, where you live, relevant experience. Only what you are comfortable sharing publicly.', 'long_text', null),
  ('Brand basics', 1, 3, 'positioning', 'What should people say this brand is known for?', null, 'long_text', null),
  ('Brand basics', 1, 4, 'existing_channels', 'List any existing channels or pages for this brand (links).', 'Past content is treated as evidence, not as your future direction.', 'long_text', null),

  ('Audience', 2, 1, 'primary_audience', 'Who is the main audience?', 'Country, age range, occupation, life stage.', 'long_text', null),
  ('Audience', 2, 2, 'audience_problems', 'What questions or problems does this audience have that you can help with?', null, 'long_text', null),
  ('Audience', 2, 3, 'audience_level', 'How technical is the audience?', null, 'single_choice', '["Complete beginners", "Some familiarity", "Mixed", "Advanced"]'),
  ('Audience', 2, 4, 'secondary_audience', 'Is there a secondary audience worth serving?', null, 'long_text', null),

  ('Language and voice', 3, 1, 'languages', 'Which languages should content use?', 'Choose every language you want; the primary one is set on the brand.', 'multi_choice', '["English", "Hindi", "Hinglish", "Other"]'),
  ('Language and voice', 3, 2, 'tone', 'How should the brand sound?', null, 'multi_choice', '["Friendly", "Practical", "Honest and direct", "Humorous", "Calm and reassuring", "Energetic", "Professional"]'),
  ('Language and voice', 3, 3, 'voice_examples', 'Name creators or pieces of content whose style you like, and say why.', null, 'long_text', null),
  ('Language and voice', 3, 4, 'voice_avoid', 'What style or wording should the brand never use?', 'For example: hype, clickbait, heavy jargon.', 'long_text', null),

  ('Content direction', 4, 1, 'pillar_priorities', 'Which content areas matter most, and in what balance?', 'The exact shares are edited in Brand Brain under Content pillars.', 'long_text', null),
  ('Content direction', 4, 2, 'formats', 'Which formats do you want to publish?', null, 'multi_choice', '["Short vertical video", "Long video", "Carousel", "Single image", "Stories", "Text post"]'),
  ('Content direction', 4, 3, 'platforms', 'Which platforms should the brand be on?', null, 'multi_choice', '["YouTube", "Instagram", "Facebook", "WhatsApp", "LinkedIn", "X", "Other"]'),
  ('Content direction', 4, 4, 'monthly_volume', 'Roughly how many pieces of content per month feel right?', null, 'text', null),

  ('Boundaries', 5, 1, 'excluded_topics', 'Which topics must the brand never cover?', null, 'long_text', null),
  ('Boundaries', 5, 2, 'sensitive_rules', 'Any rules for sensitive subjects such as immigration, tax, finance or legal matters?', 'For example: official sources only, always add a date and a disclaimer.', 'long_text', null),
  ('Boundaries', 5, 3, 'privacy_limits', 'What about your personal life, employer or family is off limits?', null, 'long_text', null),
  ('Boundaries', 5, 4, 'on_camera', 'How do you want to appear in content?', null, 'single_choice', '["My face and my voice", "My voice only", "Occasional personal clips", "Fully faceless"]'),

  ('Personal experience', 6, 1, 'personal_stories', 'Which real experiences of yours can the brand draw on?', 'These go into the Personal Knowledge Library. The system never invents experiences beyond what you provide.', 'long_text', null),
  ('Personal experience', 6, 2, 'strong_opinions', 'What opinions do you hold strongly on these topics?', null, 'long_text', null),
  ('Personal experience', 6, 3, 'time_available', 'How much time per week can you give to reviewing and approving content?', null, 'single_choice', '["Under 1 hour", "1 to 2 hours", "3 to 5 hours", "More than 5 hours"]'),

  ('Business goals', 7, 1, 'business_goal', 'What does success look like in 12 months?', 'Audience size, income, opportunities.', 'long_text', null),
  ('Business goals', 7, 2, 'revenue_streams', 'Which income sources are you open to?', null, 'multi_choice', '["Platform ad revenue", "Affiliate links", "Sponsorships", "Digital products", "Courses", "Consulting or leads"]'),
  ('Business goals', 7, 3, 'monetisation_limits', 'What would you refuse to promote, even for money?', null, 'long_text', null),
  ('Business goals', 7, 4, 'monthly_budget', 'What is the monthly budget for tools and AI?', null, 'text', null);

-- Approving a brand document supersedes the previously approved version of
-- the same kind in one transaction and records the change. Runs with the
-- caller's rights, so row-level security and the owner-only guard apply.
create or replace function public.approve_brand_document(p_document uuid, p_reason text default null)
returns public.brand_documents
language plpgsql security invoker set search_path = '' as $$
declare
  v_doc public.brand_documents;
  v_prev public.brand_documents;
begin
  select * into v_doc from public.brand_documents where id = p_document for update;
  if not found then
    raise exception 'Document not found';
  end if;
  if v_doc.status not in ('draft', 'proposed') then
    raise exception 'Only a draft or proposed document can be approved';
  end if;

  select * into v_prev from public.brand_documents
    where brand_id = v_doc.brand_id and kind = v_doc.kind and status = 'approved'
    for update;
  if found then
    update public.brand_documents set status = 'superseded' where id = v_prev.id;
  end if;

  update public.brand_documents
    set status = 'approved', approved_by = (select auth.uid()), approved_at = now(),
        reason = coalesce(p_reason, reason)
    where id = v_doc.id
    returning * into v_doc;

  -- A constitution approval also confirms the pillars and audiences that
  -- were waiting for the owner's decision.
  if v_doc.kind = 'constitution' then
    update public.content_pillars
      set status = 'approved', provenance = 'approved_decision'
      where brand_id = v_doc.brand_id and status in ('draft', 'proposed');
    update public.audiences
      set status = 'approved', provenance = 'approved_decision'
      where brand_id = v_doc.brand_id and status in ('draft', 'proposed');
  end if;

  insert into public.memory_changes
    (brand_id, entity_type, entity_id, field, previous_value, new_value, source, reason,
     approval_status, changed_by, approved_by)
  values
    (v_doc.brand_id, 'brand_document:' || v_doc.kind, v_doc.id, 'approved_version',
     case when v_prev.id is null then null else jsonb_build_object('version', v_prev.version, 'id', v_prev.id) end,
     jsonb_build_object('version', v_doc.version, 'id', v_doc.id),
     'owner_approval', p_reason, 'approved', (select auth.uid()), (select auth.uid()));

  return v_doc;
end $$;

revoke all on function public.approve_brand_document(uuid, text) from public, anon;
grant execute on function public.approve_brand_document(uuid, text) to authenticated;


-- ============================================================
-- 0003_ai_gateway.sql
-- ============================================================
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


-- ============================================================
-- 0004_research_and_ideas.sql
-- ============================================================
-- Phase 3 (first part): research sources, collected items and the idea library.

create type public.idea_status as enum ('new', 'shortlisted', 'rejected', 'used');
create type public.idea_origin as enum ('owner', 'research', 'agent');

-- A feed the brand follows. Items are collected on a schedule and on demand.
create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  pillar_id uuid references public.content_pillars (id) on delete set null,
  name text not null,
  url text not null check (url ~ '^https://'),
  enabled boolean not null default true,
  last_fetched_at timestamptz,
  last_status text,
  last_error text,
  created_at timestamptz not null default now(),
  unique (brand_id, url)
);
create index research_sources_pillar_idx on public.research_sources (pillar_id);

-- One collected article or video. The link and date are kept so every later
-- claim can be traced to its source.
create table public.research_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  source_id uuid not null references public.research_sources (id) on delete cascade,
  title text not null,
  url text not null,
  summary text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  dismissed boolean not null default false,
  unique (brand_id, url)
);
create index research_items_brand_time_idx on public.research_items (brand_id, published_at desc nulls last);
create index research_items_source_idx on public.research_items (source_id);

create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  pillar_id uuid references public.content_pillars (id) on delete set null,
  research_item_id uuid references public.research_items (id) on delete set null,
  title text not null,
  angle text,
  origin public.idea_origin not null default 'owner',
  status public.idea_status not null default 'new',
  source_url text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ideas_brand_status_idx on public.ideas (brand_id, status);
create index ideas_pillar_idx on public.ideas (pillar_id);
create index ideas_research_item_idx on public.ideas (research_item_id);

create trigger ideas_set_updated_at before update on public.ideas
  for each row execute function private.set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['research_sources', 'research_items', 'ideas']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_brand_member(brand_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_edit_brand(brand_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_edit_brand(brand_id))', t || '_delete', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;


-- ============================================================
-- 0005_content_and_approval.sql
-- ============================================================
-- Phases 4 and 6 (data layer): content items, version history, quality
-- reviews and owner approval with version locking.

create type public.content_status as enum (
  'draft', 'in_review', 'needs_revision', 'ready_for_approval',
  'approved', 'rejected', 'published'
);

create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  idea_id uuid references public.ideas (id) on delete set null,
  pillar_id uuid references public.content_pillars (id) on delete set null,
  title text not null,
  format text not null default 'short_video'
    check (format in ('short_video', 'carousel', 'image', 'text')),
  language text not null default 'English',
  status public.content_status not null default 'draft',
  hook text,
  script text not null default '',
  caption text not null default '',
  hashtags text[] not null default '{}',
  platforms text[] not null default '{}',
  -- Research sources behind the content: [{title, url, date}].
  sources jsonb not null default '[]'::jsonb,
  proposed_date date,
  quality_score integer check (quality_score between 0 and 100),
  quality_blocked boolean not null default false,
  quality_summary text,
  review_attempts integer not null default 0,
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  rejection_reason text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index content_items_brand_date_idx on public.content_items (brand_id, proposed_date);
create index content_items_brand_status_idx on public.content_items (brand_id, status);
create index content_items_pillar_idx on public.content_items (pillar_id);
create index content_items_idea_idx on public.content_items (idea_id);

-- Every saved change to the words of a piece, by a person or an agent.
create table public.content_versions (
  id bigint generated always as identity primary key,
  content_id uuid not null references public.content_items (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  version integer not null,
  title text not null,
  hook text,
  script text not null,
  caption text not null,
  author text not null check (author in ('owner', 'agent')),
  note text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (content_id, version)
);
create index content_versions_brand_idx on public.content_versions (brand_id);

-- One independent review of one version: critic, fact checker or brand editor.
create table public.content_reviews (
  id bigint generated always as identity primary key,
  content_id uuid not null references public.content_items (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  attempt integer not null,
  reviewer text not null,
  model text,
  score integer check (score between 0 and 100),
  breakdown jsonb not null default '{}'::jsonb,
  issues jsonb not null default '[]'::jsonb,
  blocking boolean not null default false,
  created_at timestamptz not null default now()
);
create index content_reviews_content_idx on public.content_reviews (content_id, attempt);
create index content_reviews_brand_idx on public.content_reviews (brand_id);

create trigger content_items_set_updated_at before update on public.content_items
  for each row execute function private.set_updated_at();

-- Approval rules, enforced in the database so no code path can bypass them:
--  * only a brand owner can approve;
--  * empty content, content with a blocking issue, or reviewed content
--    scoring under 85 cannot be approved;
--  * changing the words of approved content sends it back for approval;
--  * published content can no longer be edited.
create or replace function private.guard_content_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_words_changed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status in ('approved', 'published') then
      raise exception 'New content cannot start as approved or published';
    end if;
    return new;
  end if;

  v_words_changed := new.title is distinct from old.title
    or new.hook is distinct from old.hook
    or new.script is distinct from old.script
    or new.caption is distinct from old.caption
    or new.hashtags is distinct from old.hashtags;

  if old.status = 'published' and (v_words_changed or new.status is distinct from old.status) then
    raise exception 'Published content cannot be changed';
  end if;

  if new.status = 'published' and old.status <> 'approved' then
    raise exception 'Only approved content can be published';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if (select auth.uid()) is null or not private.is_brand_owner(new.brand_id) then
      raise exception 'Only the brand owner can approve content';
    end if;
    if v_words_changed then
      raise exception 'Save changes before approving';
    end if;
    if length(trim(new.script)) = 0 and length(trim(new.caption)) = 0 then
      raise exception 'Empty content cannot be approved';
    end if;
    if new.quality_blocked then
      raise exception 'Content with a blocking quality issue cannot be approved';
    end if;
    if new.quality_score is not null and new.quality_score < 85 then
      raise exception 'Content scoring under 85 cannot be approved';
    end if;
    new.approved_by := (select auth.uid());
    new.approved_at := now();
    new.rejection_reason := null;
  elsif old.status = 'approved' and new.status = 'approved' and v_words_changed then
    -- A material change after approval needs a fresh approval, and the old
    -- review no longer describes the new words.
    new.status := 'ready_for_approval';
    new.approved_by := null;
    new.approved_at := null;
    new.quality_score := null;
    new.quality_summary := null;
    new.quality_blocked := false;
  elsif new.status <> 'approved' and old.status = 'approved' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;

create trigger content_items_guard before insert or update on public.content_items
  for each row execute function private.guard_content_item();

do $$
declare t text;
begin
  foreach t in array array['content_items', 'content_versions', 'content_reviews']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_brand_member(brand_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_edit_brand(brand_id))', t || '_insert', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Content can be edited and removed by editors; history and reviews are
-- append-only.
create policy content_items_update on public.content_items for update to authenticated
  using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy content_items_delete on public.content_items for delete to authenticated
  using (private.can_edit_brand(brand_id) and status <> 'published');


-- ============================================================
-- 0006_app_settings.sql
-- ============================================================
-- One row of settings for the whole deployment. Holds the app's public web
-- address, used wherever a full link is needed outside a browser request
-- (scheduled jobs, emails, sign-in callbacks for connected platforms).

create table public.app_settings (
  id boolean primary key default true check (id),
  app_url text check (app_url ~ '^https://[a-z0-9.-]+$'),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (true);

create or replace function private.owns_a_brand()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.brand_members m
    where m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;
grant execute on function private.owns_a_brand() to authenticated;

alter table public.app_settings enable row level security;
create policy app_settings_select on public.app_settings for select to authenticated using (true);
create policy app_settings_update on public.app_settings for update to authenticated
  using (private.owns_a_brand()) with check (private.owns_a_brand());
revoke all on public.app_settings from anon;


-- ============================================================
-- 0007_campaigns_and_media.sql
-- ============================================================
-- Phase 5/6 backbone: campaigns, a reusable brand-level media and knowledge
-- library, and the links that let posts draw on both. The calendar stays at
-- the brand level and shows posts from every campaign together.

create type public.campaign_status as enum ('planning', 'active', 'paused', 'done', 'archived');
create type public.asset_kind as enum ('image', 'video', 'audio', 'document', 'text');

-- ---------------------------------------------------------------- campaigns
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null,
  brief text,                 -- what this campaign is about
  objective text,             -- the goal it should achieve
  status public.campaign_status not null default 'planning',
  pillar_id uuid references public.content_pillars (id) on delete set null,
  starts_on date,
  ends_on date,
  target_count integer check (target_count > 0),
  color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index campaigns_brand_idx on public.campaigns (brand_id, status);

-- ------------------------------------------------- reusable media library
-- Brand-level: upload once, reuse across any campaign. A text asset holds a
-- snippet (a rough script or note); every other kind points at a file in the
-- private "media" storage bucket.
create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  kind public.asset_kind not null,
  title text not null,
  description text,
  storage_path text,
  body text,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  width integer,
  height integer,
  duration_seconds numeric(10, 2),
  tags text[] not null default '{}',
  pillar_id uuid references public.content_pillars (id) on delete set null,
  uploaded_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  check ((kind = 'text' and body is not null) or (kind <> 'text' and storage_path is not null))
);
create index media_assets_brand_idx on public.media_assets (brand_id, kind);
create index media_assets_tags_idx on public.media_assets using gin (tags);

-- Which library assets a campaign draws on (many-to-many, so assets reuse).
create table public.campaign_assets (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  asset_id uuid not null references public.media_assets (id) on delete cascade,
  added_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (campaign_id, asset_id)
);
create index campaign_assets_asset_idx on public.campaign_assets (asset_id);

-- Which assets a specific post uses, and in what order.
create table public.content_assets (
  content_id uuid not null references public.content_items (id) on delete cascade,
  asset_id uuid not null references public.media_assets (id) on delete cascade,
  sort_order integer not null default 0,
  role text,
  created_at timestamptz not null default now(),
  primary key (content_id, asset_id)
);
create index content_assets_asset_idx on public.content_assets (asset_id);

-- --------------------------------------------- tie existing work to campaigns
alter table public.content_items add column campaign_id uuid references public.campaigns (id) on delete set null;
alter table public.ideas add column campaign_id uuid references public.campaigns (id) on delete set null;
alter table public.research_sources add column campaign_id uuid references public.campaigns (id) on delete set null;
create index content_items_campaign_idx on public.content_items (campaign_id);
create index ideas_campaign_idx on public.ideas (campaign_id);
create index research_sources_campaign_idx on public.research_sources (campaign_id);

create trigger campaigns_set_updated_at before update on public.campaigns
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS
alter table public.campaigns enable row level security;
create policy campaigns_select on public.campaigns for select to authenticated using (private.is_brand_member(brand_id));
create policy campaigns_insert on public.campaigns for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy campaigns_update on public.campaigns for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy campaigns_delete on public.campaigns for delete to authenticated using (private.can_edit_brand(brand_id));

alter table public.media_assets enable row level security;
create policy media_assets_select on public.media_assets for select to authenticated using (private.is_brand_member(brand_id));
create policy media_assets_insert on public.media_assets for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy media_assets_update on public.media_assets for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy media_assets_delete on public.media_assets for delete to authenticated using (private.can_edit_brand(brand_id));

-- Link tables inherit access from the campaign's / content's brand.
create or replace function private.campaign_brand(p_campaign uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select brand_id from public.campaigns where id = p_campaign;
$$;
create or replace function private.content_brand(p_content uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select brand_id from public.content_items where id = p_content;
$$;
grant execute on function private.campaign_brand(uuid), private.content_brand(uuid) to authenticated;

alter table public.campaign_assets enable row level security;
create policy campaign_assets_select on public.campaign_assets for select to authenticated using (private.is_brand_member(private.campaign_brand(campaign_id)));
create policy campaign_assets_insert on public.campaign_assets for insert to authenticated with check (private.can_edit_brand(private.campaign_brand(campaign_id)));
create policy campaign_assets_delete on public.campaign_assets for delete to authenticated using (private.can_edit_brand(private.campaign_brand(campaign_id)));

alter table public.content_assets enable row level security;
create policy content_assets_select on public.content_assets for select to authenticated using (private.is_brand_member(private.content_brand(content_id)));
create policy content_assets_insert on public.content_assets for insert to authenticated with check (private.can_edit_brand(private.content_brand(content_id)));
create policy content_assets_update on public.content_assets for update to authenticated using (private.can_edit_brand(private.content_brand(content_id))) with check (private.can_edit_brand(private.content_brand(content_id)));
create policy content_assets_delete on public.content_assets for delete to authenticated using (private.can_edit_brand(private.content_brand(content_id)));

revoke all on public.campaigns, public.media_assets, public.campaign_assets, public.content_assets from anon;

-- ---------------------------------------------------- private media bucket
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 524288000)
on conflict (id) do nothing;

-- Files are stored under "<brand_id>/<filename>". Access follows brand
-- membership, so one member can never read another brand's media. The helper
-- parses the brand id from the path safely: a malformed path simply denies.
create or replace function private.media_path_allowed(p_name text, p_edit boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare b uuid;
begin
  begin
    b := ((storage.foldername(p_name))[1])::uuid;
  exception when others then
    return false;
  end;
  if p_edit then
    return private.can_edit_brand(b);
  else
    return private.is_brand_member(b);
  end if;
end $$;
grant execute on function private.media_path_allowed(text, boolean) to authenticated;

create policy "media read for brand members" on storage.objects for select to authenticated
  using (bucket_id = 'media' and private.media_path_allowed(name, false));
create policy "media insert for brand editors" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and private.media_path_allowed(name, true));
create policy "media update for brand editors" on storage.objects for update to authenticated
  using (bucket_id = 'media' and private.media_path_allowed(name, true))
  with check (bucket_id = 'media' and private.media_path_allowed(name, true));
create policy "media delete for brand editors" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and private.media_path_allowed(name, true));


-- ============================================================
-- 0008_storage_pool.sql
-- ============================================================
-- Storage pool: one brand can connect several storage targets (Cloudflare R2,
-- Backblaze B2, or any S3-compatible bucket) and the app presents them as one
-- library. Each media asset records the target that holds its file.

create type public.storage_provider as enum ('cloudflare_r2', 'backblaze_b2', 's3_compatible');

create table public.storage_targets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  provider public.storage_provider not null,
  endpoint text not null check (endpoint ~ '^https://[a-z0-9.-]+(:[0-9]+)?$'),
  region text not null default 'auto',
  bucket text not null check (bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'),
  capacity_bytes bigint not null check (capacity_bytes > 0),
  enabled boolean not null default true,
  priority integer not null default 100,
  secret_id uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, name),
  unique (brand_id, endpoint, bucket)
);

alter table public.media_assets add column storage_target_id uuid references public.storage_targets (id) on delete restrict;
create index media_assets_target_idx on public.media_assets (storage_target_id);

alter table public.storage_targets enable row level security;
create policy storage_targets_select on public.storage_targets for select to authenticated using (private.is_brand_member(brand_id));
create policy storage_targets_insert on public.storage_targets for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy storage_targets_update on public.storage_targets for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy storage_targets_delete on public.storage_targets for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.storage_targets from anon;

-- Credentials are stored encrypted in Vault. Only brand owners can write them,
-- and only the server's service role can read them back.
create or replace function public.set_storage_target_secret(p_target uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.storage_targets;
  v_secret uuid;
begin
  select * into v from public.storage_targets where id = p_target;
  if not found or not private.is_brand_owner(v.brand_id) then
    raise exception 'Storage target not found';
  end if;
  if p_secret is null or length(p_secret) < 20 then
    raise exception 'The credentials look incomplete';
  end if;
  if v.secret_id is null then
    v_secret := vault.create_secret(p_secret, 'storage_target_' || p_target::text, 'Storage target credentials');
    update public.storage_targets set secret_id = v_secret where id = p_target;
  else
    perform vault.update_secret(v.secret_id, p_secret);
  end if;
end $$;

create or replace function public.get_storage_target_secret(p_target uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.storage_targets t
  join vault.decrypted_secrets s on s.id = t.secret_id
  where t.id = p_target;
$$;

create or replace function private.drop_storage_target_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;

create trigger storage_targets_drop_secret after delete on public.storage_targets
  for each row execute function private.drop_storage_target_secret();

revoke all on function public.set_storage_target_secret(uuid, text) from public, anon;
grant execute on function public.set_storage_target_secret(uuid, text) to authenticated;
revoke all on function public.get_storage_target_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_storage_target_secret(uuid) to service_role;


-- ============================================================
-- 0009_google_drive.sql
-- ============================================================
-- Google Drive as a storage target, and external file ids for providers whose
-- files are not addressed by a bucket key.

alter type public.storage_provider add value if not exists 'google_drive';

-- Drive folder ids are not lowercase bucket names. The app validates S3 bucket
-- names itself; the database only rejects empty or oversized values.
alter table public.storage_targets drop constraint if exists storage_targets_bucket_check;
alter table public.storage_targets add constraint storage_targets_bucket_check check (bucket ~ '^[A-Za-z0-9_-]{3,128}$');

alter table public.media_assets add column if not exists external_id text;
create index if not exists media_assets_external_idx on public.media_assets (external_id);


-- ============================================================
-- 0010_box.sql
-- ============================================================
-- Box as a storage target. Box rotates its refresh token on every use, so the
-- server must be able to save the renewed token without a user session.

alter type public.storage_provider add value if not exists 'box';

create or replace function public.set_storage_target_secret_service(p_target uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_secret_id uuid;
  v_new uuid;
begin
  select secret_id into v_secret_id from public.storage_targets where id = p_target;
  if not found then
    raise exception 'Storage target not found';
  end if;
  if v_secret_id is null then
    v_new := vault.create_secret(p_secret, 'storage_target_' || p_target::text, 'Storage target credentials');
    update public.storage_targets set secret_id = v_new where id = p_target;
  else
    perform vault.update_secret(v_secret_id, p_secret);
  end if;
end $$;

revoke all on function public.set_storage_target_secret_service(uuid, text) from public, anon, authenticated;
grant execute on function public.set_storage_target_secret_service(uuid, text) to service_role;


-- ============================================================
-- 0011_campaign_strategist.sql
-- ============================================================
-- AI-proposed campaigns. A proposal is a suggestion until the owner accepts it.

create table public.campaign_proposals (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected')),
  payload jsonb not null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index campaign_proposals_brand_idx on public.campaign_proposals (brand_id, status);

alter table public.campaign_proposals enable row level security;
create policy campaign_proposals_select on public.campaign_proposals for select to authenticated using (private.is_brand_member(brand_id));
create policy campaign_proposals_update on public.campaign_proposals for update to authenticated
  using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
revoke all on public.campaign_proposals from anon;

insert into public.ai_agents (key, name, responsibility, system_prompt, tier, temperature, needs_personal_knowledge, sort_order)
values (
  'campaign_strategist',
  'Campaign Strategist',
  'Proposes campaigns from market trends, past posts, the Brand Brain and the media library, and generates ideas for campaigns.',
  'You are the campaign strategist for the brand described in the brand context. Propose campaigns that fit the approved pillar shares, build on recent research, avoid repeating topics the brand has already covered recently, and use the owner''s media where it genuinely fits. Only state facts supported by the research list; never invent statistics, prices or dates. Keep every suggestion practical and within the brand''s boundaries.',
  'strong',
  0.6,
  true,
  13
);


-- ============================================================
-- 0012_queue_and_brief.sql
-- ============================================================
-- Background generation queue, and the richer campaign brief the writer uses.

alter table public.campaigns
  add column if not exists audience text,
  add column if not exists key_points text,
  add column if not exists examples text,
  add column if not exists avoid_notes text,
  add column if not exists call_to_action text;

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  content_id uuid not null unique references public.content_items (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting', 'done', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index generation_jobs_due_idx on public.generation_jobs (status, next_attempt_at);

alter table public.generation_jobs enable row level security;
create policy generation_jobs_select on public.generation_jobs for select to authenticated using (private.is_brand_member(brand_id));
create policy generation_jobs_insert on public.generation_jobs for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy generation_jobs_update on public.generation_jobs for update to authenticated
  using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
revoke all on public.generation_jobs from anon;


-- ============================================================
-- 0013_brand_kit.sql
-- ============================================================
-- Brand Kit: the look applied to every generated image and video for a brand.
-- One row per brand, created on first save. These are content colours and
-- branding, separate from the app's own interface theme.

create table public.brand_kits (
  brand_id uuid primary key references public.brands (id) on delete cascade,
  logo_asset_id uuid references public.media_assets (id) on delete set null,
  watermark_asset_id uuid references public.media_assets (id) on delete set null,
  cover_asset_id uuid references public.media_assets (id) on delete set null,
  primary_color text not null default '#38bdf8' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  accent_color text not null default '#38bdf8' check (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  background_color text not null default '#04050c' check (background_color ~ '^#[0-9a-fA-F]{6}$'),
  text_color text not null default '#ffffff' check (text_color ~ '^#[0-9a-fA-F]{6}$'),
  heading_font text not null default 'Inter',
  body_font text not null default 'Inter',
  watermark_enabled boolean not null default true,
  watermark_position text not null default 'bottom_right'
    check (watermark_position in ('top_left', 'top_right', 'bottom_left', 'bottom_right')),
  watermark_opacity numeric(3, 2) not null default 0.85 check (watermark_opacity between 0 and 1),
  watermark_scale numeric(4, 3) not null default 0.140 check (watermark_scale between 0.02 and 0.5),
  watermark_margin numeric(4, 3) not null default 0.040 check (watermark_margin between 0 and 0.2),
  tagline text,
  handle text,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);

alter table public.brand_kits enable row level security;
create policy brand_kits_select on public.brand_kits for select to authenticated using (private.is_brand_member(brand_id));
create policy brand_kits_insert on public.brand_kits for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy brand_kits_update on public.brand_kits for update to authenticated
  using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
revoke all on public.brand_kits from anon;


-- ============================================================
-- 0014_voice_and_render.sql
-- ============================================================
-- Voice settings on the Brand Kit, and per-post voiceover, scene plan and render state.

alter table public.brand_kits
  add column if not exists voice_locale text not null default 'en-IN',
  add column if not exists voice_name text not null default 'en-IN-NeerjaNeural',
  add column if not exists hindi_voice_name text not null default 'hi-IN-SwaraNeural',
  add column if not exists voice_rate numeric(3, 2) not null default 1.00 check (voice_rate between 0.5 and 2.0),
  add column if not exists music_asset_id uuid references public.media_assets (id) on delete set null;

alter table public.content_items
  add column if not exists scene_plan jsonb,
  add column if not exists voiceover_asset_id uuid references public.media_assets (id) on delete set null,
  add column if not exists voice_seconds numeric(6, 2),
  add column if not exists video_asset_id uuid references public.media_assets (id) on delete set null,
  add column if not exists render_status text not null default 'none'
    check (render_status in ('none', 'voicing', 'voiced', 'rendering', 'ready', 'failed')),
  add column if not exists render_error text,
  add column if not exists revision_note text;


-- ============================================================
-- 0015_brand_kit_avatar.sql
-- ============================================================
-- Add a profile avatar to the Brand Kit (square image used as the channel/page picture).
alter table public.brand_kits
  add column if not exists avatar_asset_id uuid references public.media_assets (id) on delete set null;


-- ============================================================
-- 0016_strong_agents.sql
-- ============================================================
-- Focus on quality: run every built-in agent on a strong model.
update public.ai_agents set tier = 'strong' where brand_id is null;


-- ============================================================
-- 0017_model_priority.sql
-- ============================================================
-- Per-model call priority, so the strongest model is tried first within a provider.
alter table public.ai_models add column if not exists priority integer not null default 100;
create index if not exists ai_models_priority_idx on public.ai_models (provider_id, priority);


-- ============================================================
-- 0018_agent_routes.sql
-- ============================================================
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


-- ============================================================
-- 0019_seed_agent_routes.sql
-- ============================================================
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


-- ============================================================
-- 0020_social_publishing.sql
-- ============================================================
-- Social publishing: connected accounts (OAuth tokens in Vault) and a publish
-- queue the worker drains on schedule. Direct auto-posting to YouTube and Meta
-- (Facebook Page + Instagram). X is omitted (its API requires a paid tier).

create table public.social_connections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  platform text not null check (platform in ('youtube', 'facebook', 'instagram')),
  account_name text,
  external_id text, -- channel id / page id / ig user id
  secret_id uuid, -- Vault: OAuth tokens as JSON
  enabled boolean not null default true,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (brand_id, platform)
);
alter table public.social_connections enable row level security;
create policy social_connections_select on public.social_connections for select to authenticated using (private.is_brand_member(brand_id));
create policy social_connections_insert on public.social_connections for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy social_connections_update on public.social_connections for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy social_connections_delete on public.social_connections for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.social_connections from anon;

-- Tokens live in Vault, written by the owner and read only by the service role.
create or replace function public.set_social_secret(p_conn uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.social_connections;
  v_secret uuid;
begin
  select * into v from public.social_connections where id = p_conn;
  if not found or not private.is_brand_owner(v.brand_id) then
    raise exception 'Connection not found';
  end if;
  if p_secret is null or length(p_secret) < 10 then
    raise exception 'The tokens look incomplete';
  end if;
  if v.secret_id is null then
    v_secret := vault.create_secret(p_secret, 'social_' || p_conn::text, 'Social connection tokens');
    update public.social_connections set secret_id = v_secret where id = p_conn;
  else
    perform vault.update_secret(v.secret_id, p_secret);
  end if;
end $$;

create or replace function public.get_social_secret(p_conn uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.social_connections c
  join vault.decrypted_secrets s on s.id = c.secret_id
  where c.id = p_conn;
$$;

create or replace function private.drop_social_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;
create trigger social_connections_drop_secret after delete on public.social_connections
  for each row execute function private.drop_social_secret();

revoke all on function public.set_social_secret(uuid, text) from public, anon;
grant execute on function public.set_social_secret(uuid, text) to authenticated;
revoke all on function public.get_social_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_social_secret(uuid) to service_role;

-- One row per (post, platform): the schedule and outcome of auto-publishing.
create table public.publish_jobs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  content_id uuid not null references public.content_items (id) on delete cascade,
  platform text not null check (platform in ('youtube', 'facebook', 'instagram')),
  status text not null default 'queued' check (status in ('queued', 'publishing', 'published', 'failed', 'canceled')),
  scheduled_at timestamptz not null default now(),
  external_post_id text,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (content_id, platform)
);
create index publish_jobs_due_idx on public.publish_jobs (status, scheduled_at);
create index publish_jobs_brand_idx on public.publish_jobs (brand_id);
alter table public.publish_jobs enable row level security;
create policy publish_jobs_select on public.publish_jobs for select to authenticated using (private.is_brand_member(brand_id));
create policy publish_jobs_insert on public.publish_jobs for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy publish_jobs_update on public.publish_jobs for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy publish_jobs_delete on public.publish_jobs for delete to authenticated using (private.can_edit_brand(brand_id));
revoke all on public.publish_jobs from anon;
create trigger publish_jobs_set_updated_at before update on public.publish_jobs
  for each row execute function private.set_updated_at();


-- ============================================================
-- 0021_brand_kit_music.sql
-- ============================================================
-- Optional background-music track for a brand's videos (an audio asset mixed
-- low under the narration).
alter table public.brand_kits
  add column if not exists music_asset_id uuid references public.media_assets (id) on delete set null;


-- ============================================================
-- 0022_evergreen_bank.sql
-- ============================================================
-- 1. How a post's words were produced, so the owner can always tell:
--    'ai' (written and reviewed by the AI agents), 'library' (an evergreen post
--    used as a stand-in, no AI at the time), 'reading_list' (a no-AI list of
--    links from collected research) or 'owner' (typed by a person).
alter table public.content_items
  add column if not exists written_by text check (written_by in ('ai', 'library', 'reading_list', 'owner'));

-- 2. The brand's own bank of evergreen posts. While AI is working, new timeless
--    posts are written, reviewed and saved here; when no AI is available, a
--    calendar slot is filled from this bank first (then the built-in library).
create table public.evergreen_posts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  pillar_id uuid references public.content_pillars (id) on delete set null,
  format text not null default 'short_video' check (format in ('short_video', 'carousel', 'image', 'text')),
  language text not null default 'English',
  title text not null,
  hook text not null default '',
  script text not null,
  caption text not null default '',
  hashtags text[] not null default '{}',
  source text not null default 'ai' check (source in ('ai', 'owner')),
  quality_score integer check (quality_score between 0 and 100),
  -- Set when the post is used for a calendar slot; null means available.
  used_content_id uuid references public.content_items (id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index evergreen_posts_title_idx on public.evergreen_posts (brand_id, lower(title));
create index evergreen_posts_available_idx on public.evergreen_posts (brand_id, format, language) where used_content_id is null;
create index evergreen_posts_pillar_idx on public.evergreen_posts (pillar_id);
create index evergreen_posts_used_idx on public.evergreen_posts (used_content_id);

alter table public.evergreen_posts enable row level security;
create policy evergreen_posts_select on public.evergreen_posts for select to authenticated using (private.is_brand_member(brand_id));
create policy evergreen_posts_insert on public.evergreen_posts for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy evergreen_posts_update on public.evergreen_posts for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy evergreen_posts_delete on public.evergreen_posts for delete to authenticated using (private.can_edit_brand(brand_id));
revoke all on public.evergreen_posts from anon;


-- ============================================================
-- 0023_brand_kit_music_preset.sql
-- ============================================================
-- Built-in background music. The app now ships its own royalty-free tracks, so
-- a brand can have music without uploading anything. The Brand Kit stores one
-- choice: 'none' (voice only), 'auto' (a track that suits each post's topic), or
-- the key of one built-in track. An uploaded track (music_asset_id, from 0021)
-- still takes priority when one is set.
alter table public.brand_kits
  add column if not exists music_preset text not null default 'none';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'brand_kits_music_preset_check') then
    alter table public.brand_kits
      add constraint brand_kits_music_preset_check check (music_preset ~ '^[a-z0-9-]{1,40}$');
  end if;
end $$;


-- ============================================================
-- 0024_playbook_and_post_music.sql
-- ============================================================
-- 1. An editable writing playbook.
--
-- The hook formulas, format structures and ready-made posts ship with the app
-- and stay in code. This table holds a brand's own changes on top of them: a
-- row whose key matches a built-in replaces it (or, with enabled = false,
-- switches it off); a row with a new key adds something of the owner's own.
-- Deleting a row puts the built-in back.
--   kind 'hook'      data = { "pattern": text, "example": text }
--   kind 'structure' data = { "steps": [text, ...] }      key = the format
--   kind 'post'      data = { title, category, format, language, hook, script,
--                             caption, hashtags: [text], example: boolean }
create table if not exists public.playbook_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  kind text not null check (kind in ('hook', 'structure', 'post')),
  key text not null check (key ~ '^[a-z0-9_-]{1,80}$'),
  data jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  updated_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, kind, key)
);
create index if not exists playbook_items_updated_by_idx on public.playbook_items (updated_by);

alter table public.playbook_items enable row level security;

-- Every member can read the playbook; only the owner can change it.
drop policy if exists playbook_items_select on public.playbook_items;
drop policy if exists playbook_items_insert on public.playbook_items;
drop policy if exists playbook_items_update on public.playbook_items;
drop policy if exists playbook_items_delete on public.playbook_items;
create policy playbook_items_select on public.playbook_items for select to authenticated using (private.is_brand_member(brand_id));
create policy playbook_items_insert on public.playbook_items for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy playbook_items_update on public.playbook_items for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy playbook_items_delete on public.playbook_items for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.playbook_items from anon;

-- 2. Music for one post.
--
-- Null means "follow the Brand Kit". Otherwise 'none', 'auto' or the key of a
-- built-in track, for this post only.
alter table public.content_items
  add column if not exists music_preset text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_music_preset_check') then
    alter table public.content_items
      add constraint content_items_music_preset_check check (music_preset is null or music_preset ~ '^[a-z0-9-]{1,40}$');
  end if;
end $$;


-- ============================================================
-- 0025_slide_images.sql
-- ============================================================
-- Slide images for carousel and image posts.
--
-- A carousel post gets one branded image per slide and an image post gets one,
-- drawn by the render worker from the post's own words. These columns hold the
-- state of that job and the finished images, in slide order.
--   slides_status: none      the post has no slides (a video or a text post)
--                  pending   waiting for the worker
--                  rendering being drawn now
--                  ready     slide_asset_ids holds the images
--                  failed    slides_error says why
alter table public.content_items
  add column if not exists slides_status text not null default 'none',
  add column if not exists slides_error text,
  add column if not exists slide_asset_ids uuid[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_slides_status_check') then
    alter table public.content_items
      add constraint content_items_slides_status_check
      check (slides_status in ('none', 'pending', 'rendering', 'ready', 'failed'));
  end if;
end $$;

-- The worker asks for the oldest waiting post.
create index if not exists content_items_slides_pending_idx
  on public.content_items (updated_at)
  where slides_status = 'pending';

-- Posts that already exist and should have slides are queued, so their images
-- are made on the worker's next run without anyone having to ask.
update public.content_items
   set slides_status = 'pending'
 where slides_status = 'none'
   and format in ('carousel', 'image')
   and length(trim(script)) > 0
   and status <> 'published';


-- ============================================================
-- 0026_database_timer.sql
-- ============================================================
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


-- ============================================================
-- 0027_posting_schedule.sql
-- ============================================================
-- When posts go out: the audience's time zone, the days to post on and the
-- times of day, per brand. Shape:
--   { "timezone": "Asia/Kolkata", "days": [0,1,2,3,4,5,6],
--     "weekdayTimes": ["20:00","13:00","08:30"], "weekendTimes": ["11:00","20:00"] }
-- Null means "use the defaults for the brand's time zone".
alter table public.brands
  add column if not exists posting_schedule jsonb;


-- ============================================================
-- 0028_brand_identity.sql
-- ============================================================
-- The wider brand identity on the Brand Kit: logo variants, a fuller palette,
-- voice and messaging rules, brand hashtags, a caption sign-off, imagery style,
-- social profiles and legal lines. One JSON document, read and checked by the
-- app (src/lib/brand-kit/identity.ts); empty means nothing is set.
alter table public.brand_kits
  add column if not exists identity jsonb not null default '{}'::jsonb;


-- ============================================================
-- 0029_linkedin.sql
-- ============================================================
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


-- ============================================================
-- 0030_published_dates.sql
-- ============================================================
-- A published post keeps its words locked, but its calendar date, channels
-- and music can still change (so a post published without a date can take
-- the day it went out). Before this, the rule that only approved posts may
-- become published also refused every change to a post already published.
-- Safe to run more than once.

create or replace function private.guard_content_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_words_changed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status in ('approved', 'published') then
      raise exception 'New content cannot start as approved or published';
    end if;
    return new;
  end if;

  v_words_changed := new.title is distinct from old.title
    or new.hook is distinct from old.hook
    or new.script is distinct from old.script
    or new.caption is distinct from old.caption
    or new.hashtags is distinct from old.hashtags;

  if old.status = 'published' and (v_words_changed or new.status is distinct from old.status) then
    raise exception 'Published content cannot be changed';
  end if;

  if new.status = 'published' and old.status not in ('approved', 'published') then
    raise exception 'Only approved content can be published';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if (select auth.uid()) is null or not private.is_brand_owner(new.brand_id) then
      raise exception 'Only the brand owner can approve content';
    end if;
    if v_words_changed then
      raise exception 'Save changes before approving';
    end if;
    if length(trim(new.script)) = 0 and length(trim(new.caption)) = 0 then
      raise exception 'Empty content cannot be approved';
    end if;
    if new.quality_blocked then
      raise exception 'Content with a blocking quality issue cannot be approved';
    end if;
    if new.quality_score is not null and new.quality_score < 85 then
      raise exception 'Content scoring under 85 cannot be approved';
    end if;
    new.approved_by := (select auth.uid());
    new.approved_at := now();
    new.rejection_reason := null;
  elsif old.status = 'approved' and new.status = 'approved' and v_words_changed then
    -- A material change after approval needs a fresh approval, and the old
    -- review no longer describes the new words.
    new.status := 'ready_for_approval';
    new.approved_by := null;
    new.approved_at := null;
    new.quality_score := null;
    new.quality_summary := null;
    new.quality_blocked := false;
  elsif new.status <> 'approved' and old.status = 'approved' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;


-- ============================================================
-- 0031_knowledge_search_indexes.sql
-- ============================================================
-- Optional: fast fact selection once Personal knowledge is large (tens of
-- thousands of facts). The app works without it; with it, choosing the facts
-- for a post (by topic tag and by words) stays quick however many there are.
-- Safe to run more than once.

-- Topic tags and the core profile ("topic:housing", "core") are matched with
-- array overlap/contains.
create index if not exists personal_knowledge_tags_idx
  on public.personal_knowledge using gin (tags);

-- Matching a post's words against the facts (the same expression the app's
-- search uses, so Postgres can use the index).
create index if not exists personal_knowledge_body_search_idx
  on public.personal_knowledge using gin (to_tsvector('english', body));

-- Verified facts of a brand, newest first (the default candidates).
create index if not exists personal_knowledge_brand_verified_idx
  on public.personal_knowledge (brand_id, verified, updated_at desc);


-- ============================================================
-- 0032_knowledge_vectors.sql
-- ============================================================
-- Meaning search for Personal knowledge (pgvector). Optional: run it once in
-- Supabase → SQL Editor when you want meaning search (Settings → Personal
-- knowledge search). Each fact gets a "meaning fingerprint" (an embedding),
-- so a post about "the year I arrived" finds the fact "moved in 2019" even
-- with no shared words. Safe to run more than once.

create extension if not exists vector with schema extensions;

alter table public.personal_knowledge add column if not exists embedding extensions.vector(1024);
-- When the fingerprint was made; a fact edited since then is made again.
alter table public.personal_knowledge add column if not exists embedded_at timestamptz;

create index if not exists personal_knowledge_embedding_idx
  on public.personal_knowledge using hnsw (embedding extensions.vector_cosine_ops);

-- The facts of a brand closest in meaning to a fingerprint, closest first.
create or replace function public.match_personal_knowledge(p_brand uuid, p_embedding extensions.vector(1024), p_count int default 60)
returns table (id uuid, kind public.knowledge_kind, title text, body text, tags text[], created_at timestamptz, updated_at timestamptz, similarity double precision)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select k.id, k.kind, k.title, k.body, k.tags, k.created_at, k.updated_at, 1 - (k.embedding <=> p_embedding) as similarity
  from public.personal_knowledge k
  where k.brand_id = p_brand and k.verified and k.embedding is not null
  order by k.embedding <=> p_embedding
  limit greatest(1, least(p_count, 200));
$$;

revoke all on function public.match_personal_knowledge(uuid, extensions.vector, int) from public, anon, authenticated;
grant execute on function public.match_personal_knowledge(uuid, extensions.vector, int) to service_role;


-- ============================================================
-- 0033_long_video.sql
-- ============================================================
-- Long YouTube videos (6 to 9 minutes, landscape): a fifth post format.
alter table public.content_items drop constraint if exists content_items_format_check;
alter table public.content_items
  add constraint content_items_format_check
  check (format in ('short_video', 'long_video', 'carousel', 'image', 'text'));


-- ============================================================
-- 0034_owner_approves_as_is.sql
-- ============================================================
-- The owner can approve a post as it is, whatever its review score. Before
-- this, the database refused any approval under 85, so "Approve as it is"
-- (Needs me → Fix and approve, and the post page) always failed with
-- "Content scoring under 85 cannot be approved". Only the brand owner can
-- approve at all, and a post with a blocking quality issue is still refused.
--
-- Also: a change the owner asks for at Ready to schedule ("Amend") is
-- approved again by itself once rewritten (the owner approved the script
-- already and asked for this change). That approval is made by the server,
-- which the old rule refused, so amended posts fell back to "Approve posts".
-- It is now accepted, but only while the owner's own change request for
-- that post is open (asked in the last 4 days and not yet done).
-- Safe to run more than once.

create or replace function private.guard_content_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_words_changed boolean;
  v_asker uuid;
begin
  if tg_op = 'INSERT' then
    if new.status in ('approved', 'published') then
      raise exception 'New content cannot start as approved or published';
    end if;
    return new;
  end if;

  v_words_changed := new.title is distinct from old.title
    or new.hook is distinct from old.hook
    or new.script is distinct from old.script
    or new.caption is distinct from old.caption
    or new.hashtags is distinct from old.hashtags;

  if old.status = 'published' and (v_words_changed or new.status is distinct from old.status) then
    raise exception 'Published content cannot be changed';
  end if;

  if new.status = 'published' and old.status not in ('approved', 'published') then
    raise exception 'Only approved content can be published';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if (select auth.uid()) is null then
      select a.actor_id into v_asker
      from public.audit_logs a
      join public.brand_members m on m.brand_id = new.brand_id and m.user_id = a.actor_id and m.role = 'owner'
      where a.entity_id = new.id
        and a.action = 'content.amend'
        and a.created_at > now() - interval '4 days'
        and not exists (
          select 1 from public.audit_logs d
          where d.entity_id = new.id and d.action = 'content.amend_done' and d.id > a.id
        )
      order by a.id desc
      limit 1;
    end if;
    if v_asker is null and ((select auth.uid()) is null or not private.is_brand_owner(new.brand_id)) then
      raise exception 'Only the brand owner can approve content';
    end if;
    if v_words_changed then
      raise exception 'Save changes before approving';
    end if;
    if length(trim(new.script)) = 0 and length(trim(new.caption)) = 0 then
      raise exception 'Empty content cannot be approved';
    end if;
    if new.quality_blocked then
      raise exception 'Content with a blocking quality issue cannot be approved';
    end if;
    -- A score under 85 no longer blocks: only the owner can approve (checked
    -- above), and "Approve as it is" is the owner's own decision. A post with
    -- a blocking issue (a false or unsafe claim) still cannot be approved.
    new.approved_by := coalesce((select auth.uid()), v_asker);
    new.approved_at := now();
    new.rejection_reason := null;
  elsif old.status = 'approved' and new.status = 'approved' and v_words_changed then
    -- A material change after approval needs a fresh approval, and the old
    -- review no longer describes the new words.
    new.status := 'ready_for_approval';
    new.approved_by := null;
    new.approved_at := null;
    new.quality_score := null;
    new.quality_summary := null;
    new.quality_blocked := false;
  elsif new.status <> 'approved' and old.status = 'approved' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;


-- ============================================================
-- 0035_terabox_archive.sql
-- ============================================================
-- TeraBox as an archive for published videos (moved there some days after
-- they went out on every channel; they still play in the app). Its login is
-- kept in Vault like every other storage target's credentials.

alter type public.storage_provider add value if not exists 'terabox';


-- ============================================================
-- 0036_lighter_timer.sql
-- ============================================================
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


-- ============================================================
-- 0037_github_publisher_trigger.sql
-- ============================================================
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


-- ============================================================
-- 0038_cpu_guard.sql
-- ============================================================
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


-- ============================================================
-- 0039_presenter_choice.sql
-- ============================================================
-- The owner as presenter: a post's own choice, whatever Settings say.
-- Null follows Settings → Presenter; 'on' shows the owner in this post's
-- video, 'off' leaves them out. The presenter's settings, looks and voice
-- live in the Brand Kit's identity document (no table needed).
alter table public.content_items
  add column if not exists presenter text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_presenter_check') then
    alter table public.content_items
      add constraint content_items_presenter_check check (presenter is null or presenter in ('on', 'off'));
  end if;
end $$;


-- ============================================================
-- 0040_presenter_lipsync.sql
-- ============================================================
-- The owner as presenter, version 2: lip-sync made in parts, side by side.
--
-- A video that shows the owner needs their look lip-synced to its voice, a
-- few seconds of computer time per frame: about an hour and a half for a
-- short video, ten hours or more for a long one. The presenter workflow
-- (.github/workflows/presenter.yml) runs up to six GitHub jobs at once; each
-- takes the next part waiting here, makes it, stores it in the brand's
-- storage and marks it done. When every part of a video is done, the video
-- is made (src/lib/media/presenter-lipsync.ts, presenter-core.ts).
--
-- One row per video and voiceover in presenter_lipsync (a new voiceover
-- starts afresh), one row per part in presenter_lipsync_parts. Only the
-- server reads or writes them.
--
-- Run once in Supabase → SQL Editor, after 0039. Safe to run again.

create table if not exists public.presenter_lipsync (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  content_id uuid not null references public.content_items(id) on delete cascade,
  -- The voice this lip-sync matches, and the look (outfit) it uses.
  voiceover_asset_id uuid not null,
  look_id uuid not null,
  -- The plan: frame, hook, length and the circle's size (presenter-core.ts).
  plan jsonb not null,
  status text not null default 'working' check (status in ('working', 'ready', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (content_id, voiceover_asset_id)
);

create table if not exists public.presenter_lipsync_parts (
  lipsync_id uuid not null references public.presenter_lipsync(id) on delete cascade,
  part integer not null check (part >= 0),
  kind text not null check (kind in ('full', 'circle')),
  fps integer not null check (fps between 1 and 60),
  start_frame integer not null check (start_frame >= 0),
  end_frame integer not null,
  status text not null default 'waiting' check (status in ('waiting', 'working', 'done', 'failed')),
  tries integer not null default 0,
  claimed_at timestamptz,
  -- The finished part: a video file in the brand's storage (media_assets).
  asset_id uuid,
  error text,
  updated_at timestamptz not null default now(),
  primary key (lipsync_id, part),
  check (end_frame > start_frame)
);

create index if not exists presenter_lipsync_working_idx on public.presenter_lipsync (status, created_at);
create index if not exists presenter_lipsync_parts_waiting_idx on public.presenter_lipsync_parts (status, claimed_at);

alter table public.presenter_lipsync enable row level security;
alter table public.presenter_lipsync_parts enable row level security;
revoke all on table public.presenter_lipsync from anon, authenticated;
revoke all on table public.presenter_lipsync_parts from anon, authenticated;


-- ============================================================
-- 0041_presenter_gpu.sql
-- ============================================================
-- The owner as presenter: graphics cards for the lip-sync.
--
-- The presenter workflow (.github/workflows/presenter.yml) first tries free
-- graphics cards, in this order: Modal, Kaggle, Google Colab (each only when
-- its keys are set as repository secrets). GitHub's own runners take over
-- whatever they do not make (src/lib/media/presenter-gpu-core.ts).
--
-- presenter_gpu_runs: one row per run on a provider, to keep within each
-- provider's free allowance, to rest a provider after a failure, and to see
-- what each one made. A part taken by a graphics card carries the run and a
-- lease: when the lease runs out, or the run is ended, the part is offered
-- again (to the next provider or to GitHub).
--
-- Only the server reads or writes these. Run once in Supabase → SQL Editor,
-- after 0040. Safe to run again. Until it is run, everything works as before
-- on GitHub's runners alone.

alter table public.presenter_lipsync_parts
  add column if not exists provider text,
  add column if not exists gpu_run_id uuid,
  add column if not exists lease_until timestamptz,
  -- Where the part's file was to be uploaded: a graphics card's report is
  -- accepted only for that file.
  add column if not exists output_path text,
  add column if not exists output_target_id text;

create table if not exists public.presenter_gpu_runs (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('modal', 'kaggle', 'colab')),
  status text not null default 'starting' check (status in ('starting', 'working', 'finished', 'failed')),
  started_at timestamptz not null default now(),
  -- The last time the run took or reported a part.
  seen_at timestamptz,
  ended_at timestamptz,
  parts integer not null default 0,
  error text
);

create index if not exists presenter_gpu_runs_started_idx on public.presenter_gpu_runs (started_at desc);
create index if not exists presenter_lipsync_parts_gpu_run_idx on public.presenter_lipsync_parts (gpu_run_id) where gpu_run_id is not null;

alter table public.presenter_gpu_runs enable row level security;
revoke all on table public.presenter_gpu_runs from anon, authenticated;


-- Which updates this database has (read by the database-update workflow).
create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now());
revoke all on private.schema_migrations from public;
insert into private.schema_migrations (name) values
  ('0001_foundation_brand_brain'),
  ('0002_discovery_seed_and_approval'),
  ('0003_ai_gateway'),
  ('0004_research_and_ideas'),
  ('0005_content_and_approval'),
  ('0006_app_settings'),
  ('0007_campaigns_and_media'),
  ('0008_storage_pool'),
  ('0009_google_drive'),
  ('0010_box'),
  ('0011_campaign_strategist'),
  ('0012_queue_and_brief'),
  ('0013_brand_kit'),
  ('0014_voice_and_render'),
  ('0015_brand_kit_avatar'),
  ('0016_strong_agents'),
  ('0017_model_priority'),
  ('0018_agent_routes'),
  ('0019_seed_agent_routes'),
  ('0020_social_publishing'),
  ('0021_brand_kit_music'),
  ('0022_evergreen_bank'),
  ('0023_brand_kit_music_preset'),
  ('0024_playbook_and_post_music'),
  ('0025_slide_images'),
  ('0026_database_timer'),
  ('0027_posting_schedule'),
  ('0028_brand_identity'),
  ('0029_linkedin'),
  ('0030_published_dates'),
  ('0031_knowledge_search_indexes'),
  ('0032_knowledge_vectors'),
  ('0033_long_video'),
  ('0034_owner_approves_as_is'),
  ('0035_terabox_archive'),
  ('0036_lighter_timer'),
  ('0037_github_publisher_trigger'),
  ('0038_cpu_guard'),
  ('0039_presenter_choice'),
  ('0040_presenter_lipsync'),
  ('0041_presenter_gpu')
on conflict do nothing;
