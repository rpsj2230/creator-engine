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
