-- Optional background-music track for a brand's videos (an audio asset mixed
-- low under the narration).
alter table public.brand_kits
  add column if not exists music_asset_id uuid references public.media_assets (id) on delete set null;
