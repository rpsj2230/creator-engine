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
