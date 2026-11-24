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
