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
