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
