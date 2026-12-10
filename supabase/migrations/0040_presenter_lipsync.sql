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
