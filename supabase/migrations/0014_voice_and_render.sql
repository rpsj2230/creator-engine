-- Voice settings on the Brand Kit, and per-post voiceover, scene plan and render state.

alter table public.brand_kits
  add column if not exists voice_locale text not null default 'en-IN',
  add column if not exists voice_name text not null default 'en-IN-NeerjaNeural',
  add column if not exists hindi_voice_name text not null default 'hi-IN-SwaraNeural',
  add column if not exists voice_rate numeric(3, 2) not null default 1.00 check (voice_rate between 0.5 and 2.0),
  add column if not exists music_asset_id uuid references public.media_assets (id) on delete set null;

alter table public.content_items
  add column if not exists scene_plan jsonb,
  add column if not exists voiceover_asset_id uuid references public.media_assets (id) on delete set null,
  add column if not exists voice_seconds numeric(6, 2),
  add column if not exists video_asset_id uuid references public.media_assets (id) on delete set null,
  add column if not exists render_status text not null default 'none'
    check (render_status in ('none', 'voicing', 'voiced', 'rendering', 'ready', 'failed')),
  add column if not exists render_error text,
  add column if not exists revision_note text;
