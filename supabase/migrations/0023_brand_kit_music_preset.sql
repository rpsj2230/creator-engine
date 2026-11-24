-- Built-in background music. The app now ships its own royalty-free tracks, so
-- a brand can have music without uploading anything. The Brand Kit stores one
-- choice: 'none' (voice only), 'auto' (a track that suits each post's topic), or
-- the key of one built-in track. An uploaded track (music_asset_id, from 0021)
-- still takes priority when one is set.
alter table public.brand_kits
  add column if not exists music_preset text not null default 'none';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'brand_kits_music_preset_check') then
    alter table public.brand_kits
      add constraint brand_kits_music_preset_check check (music_preset ~ '^[a-z0-9-]{1,40}$');
  end if;
end $$;
