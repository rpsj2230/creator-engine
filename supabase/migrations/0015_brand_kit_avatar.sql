-- Add a profile avatar to the Brand Kit (square image used as the channel/page picture).
alter table public.brand_kits
  add column if not exists avatar_asset_id uuid references public.media_assets (id) on delete set null;
