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
