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
