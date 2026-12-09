-- Sets up the owner as presenter straight in the database, while the app is
-- down. Safe to run more than once; it never deletes anything. Run it in
-- Supabase → SQL Editor.
--
-- 1. Run it once as it is. Nothing changes yet: the result shows the folder
--    to upload to, "media / <brand id> / presenter".
-- 2. In Supabase → Storage → media, open the folder named with that brand
--    id (create it if it is missing), create a folder "presenter" inside it
--    ("Presenter" works too) and upload:
--    - one recording of your voice: 20 to 30 seconds of clear speech, no
--      music (mp3, m4a or wav). With several, the largest file is used;
--    - your clips: one outfit each, face to camera, talking, 8 to 30
--      seconds, with no one else's watermark (mp4 or mov). A landscape clip
--      gives the best close-up for long videos. Each file's name becomes the
--      look's name ("Navy shirt.mp4"); put "blur" in the name to soften that
--      clip's background ("Navy shirt blur.mp4"). At most 12 clips become
--      looks, in the order they were uploaded;
--    - photos, if you like: they are kept with the rest, not used in videos.
--    Files put anywhere else are listed under files_in_wrong_place: select
--    them in Storage, choose Move, type the folder shown under
--    upload_folder (without the "media /" part and the spaces), and run this
--    again.
-- 3. Run it again. It adds the files to the Media library and saves the
--    presenter: on; every English video, short and long, shows you (full
--    screen for the hook, then in a circle, lower left); your cloned voice
--    reads every English video; about half the covers show you cut out
--    beside the words. Running this step is your confirmation that the
--    clips and the recording are of you (the tick box in Settings).
--
-- This folder is only for while the app is down. Once the app runs again:
-- - it prepares the looks (the presenter workflow on GitHub Actions, started
--   by the hourly dispatcher; about an hour and a quarter a look);
-- - it moves these files to the brand's usual storage, with every other
--   file, and empties this folder within a few hours (the Media library
--   entries, the voice and the looks stay as they are);
-- - from then on, add or change clips and the recording in Settings →
--   Presenter, not here.
-- Looks already saved, and choices changed later in Settings (which videos,
-- the voice, the covers, the corner), are kept; a run switches the presenter
-- on, and the largest recording in the folder becomes the voice.

-- The uploaded files, added to the Media library (once each). They are
-- tagged "presenter", so none is ever used as a scene picture, and count as
-- uploaded by the owner, so the automatic clean-up keeps them.
insert into public.media_assets (brand_id, kind, title, description, storage_path, mime_type, size_bytes, tags, uploaded_by, created_at)
select b.id,
       f.kind::public.asset_kind,
       f.title,
       case f.kind
         when 'audio' then 'Recording of the owner''s voice, for the presenter''s cloned voice.'
         when 'video' then 'A clip of the owner, for the presenter (one look).'
         else 'A photo of the owner, kept with the presenter''s files (not used in videos).'
       end,
       o.name,
       nullif(o.metadata ->> 'mimetype', ''),
       nullif(o.metadata ->> 'size', '')::bigint,
       case f.kind when 'audio' then '{}'::text[] else array['presenter'] end,
       (select bm.user_id from public.brand_members bm
         where bm.brand_id = b.id and bm.role = 'owner'
         order by bm.created_at limit 1),
       coalesce(o.created_at, now())  -- when it was uploaded: the looks keep that order
from storage.objects o
join public.brands b on b.id::text = lower(split_part(o.name, '/', 1))
cross join lateral (
  select
    case
      when lower(coalesce(o.metadata ->> 'mimetype', '')) like 'audio/%'
        or lower(o.name) ~ '\.(mp3|m4a|wav|aac|ogg|oga|opus|flac)$' then 'audio'
      when lower(coalesce(o.metadata ->> 'mimetype', '')) like 'video/%'
        or lower(o.name) ~ '\.(mp4|mov|m4v|webm)$' then 'video'
      when lower(coalesce(o.metadata ->> 'mimetype', '')) like 'image/%'
        or lower(o.name) ~ '\.(jpe?g|png|webp|heic|heif)$' then 'image'
    end as kind,
    left(regexp_replace(split_part(o.name, '/', 3), '\.[^.]+$', ''), 200) as title
) f
where o.bucket_id = 'media'
  and o.name ~* '^[^/]+/presenter/[^/.][^/]*$'
  and f.kind is not null
  and not exists (select 1 from public.media_assets m where m.storage_path = o.name);

-- The presenter's settings, for each brand with files in its folder. Looks
-- already saved are kept as they are; new clips are added after them,
-- waiting to be prepared, up to 12 looks in all.
with files as (
  select m.brand_id, m.id, m.kind, m.title, m.size_bytes, m.created_at
  from public.media_assets m
  where m.storage_target_id is null
    and m.storage_path ~* ('^' || m.brand_id::text || '/presenter/[^/]+$')
    and m.kind in ('audio', 'video')
),
kit as (
  select k.brand_id,
         case when jsonb_typeof(k.identity -> 'presenter') = 'object' then k.identity -> 'presenter' else '{}'::jsonb end as p
  from public.brand_kits k
  where exists (select 1 from files f where f.brand_id = k.brand_id)
),
saved as (
  select kit.brand_id,
         case when jsonb_typeof(kit.p -> 'looks') = 'array' then kit.p -> 'looks' else '[]'::jsonb end as looks
  from kit
),
voice as (
  select distinct on (brand_id) brand_id, id
  from files
  where kind = 'audio'
  order by brand_id, size_bytes desc nulls last, created_at desc
),
candidates as (
  select f.*, row_number() over (partition by f.brand_id order by f.created_at, f.title) as n
  from files f
  join saved s on s.brand_id = f.brand_id
  where f.kind = 'video'
    and not exists (select 1 from jsonb_array_elements(s.looks) l where l ->> 'id' = f.id::text)
),
new_looks as (
  select c.brand_id,
         jsonb_agg(jsonb_build_object(
           'id', c.id,
           'label', coalesce(nullif(left(btrim(regexp_replace(regexp_replace(c.title, '\yblur(red)?\y|[_-]+', ' ', 'gi'), '\s+', ' ', 'g')), 40), ''), 'Look'),
           'blur', c.title ~* '\yblur(red)?\y',
           'status', 'waiting',
           'hdAssetId', null, 'dataAssetId', null,
           'wideHdAssetId', null, 'wideDataAssetId', null,
           'cutoutAssetId', null,
           'error', null, 'claimedAt', null, 'tries', 0,
           'preparedAt', null, 'lastUsedAt', null, 'paused', false
         ) order by c.n) as looks
  from candidates c
  join saved s on s.brand_id = c.brand_id
  where c.n <= 12 - jsonb_array_length(s.looks)  -- MAX_LOOKS in presenter-core.ts
  group by c.brand_id
)
update public.brand_kits k
set identity = jsonb_set(k.identity, '{presenter}',
      -- The owner's choices, the first time; later changes in Settings stay.
      jsonb_build_object('scope', 'all', 'voiceScope', 'all', 'corner', 'lower_left', 'covers', 'half')
      || kit.p
      || jsonb_build_object(
           'enabled', true,
           'consent', true,
           'voiceAssetId', coalesce(voice.id::text, kit.p ->> 'voiceAssetId'),
           'looks', saved.looks || coalesce(new_looks.looks, '[]'::jsonb)
         )),
    updated_at = now()
from kit
join saved on saved.brand_id = kit.brand_id
left join voice on voice.brand_id = kit.brand_id
left join new_looks on new_looks.brand_id = kit.brand_id
where k.brand_id = kit.brand_id;

-- Where things stand, per brand.
with misplaced as (
  -- Files in a "presenter" folder that is not directly inside a brand's folder.
  select o.name
  from storage.objects o
  where o.bucket_id = 'media'
    and o.name ~* '(^|/)presenter/'
    and split_part(o.name, '/', -1) !~ '^\.'
    and not exists (
      select 1 from public.brands b
      where o.name ~* ('^' || b.id::text || '/presenter/[^/]+$')
    )
),
here as (
  select m.brand_id, m.kind, m.id
  from public.media_assets m
  where m.storage_path ~* ('^' || m.brand_id::text || '/presenter/[^/]+$')
)
select b.name as brand,
       'media / ' || b.id || ' / presenter' as upload_folder,
       (select count(*) from here where here.brand_id = b.id and here.kind = 'audio') as recordings,
       (select count(*) from here where here.brand_id = b.id and here.kind = 'video') as clips,
       (select count(*) from here where here.brand_id = b.id and here.kind = 'image') as photos,
       (select count(*) from misplaced) as files_in_wrong_place,
       coalesce(k.identity -> 'presenter' ->> 'enabled', 'false') = 'true' as presenter_on,
       (select m.title from public.media_assets m
         where m.id::text = k.identity -> 'presenter' ->> 'voiceAssetId') as voice_recording,
       (select string_agg((l ->> 'label') || ' (' || (l ->> 'status')
                 || case when l ->> 'blur' = 'true' then ', background softened' else '' end || ')',
                 '; ' order by t.n)
          from jsonb_array_elements(case when jsonb_typeof(k.identity -> 'presenter' -> 'looks') = 'array'
                                         then k.identity -> 'presenter' -> 'looks' else '[]'::jsonb end)
               with ordinality as t(l, n)) as looks,
       (select count(*) from here
         where here.brand_id = b.id and here.kind = 'video'
           and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(k.identity -> 'presenter' -> 'looks') = 'array'
                                                                    then k.identity -> 'presenter' -> 'looks' else '[]'::jsonb end) l
                           where l ->> 'id' = here.id::text)) as clips_not_used,
       case
         when k.brand_id is null then 'This brand has no Brand Kit yet: save it once in the app first.'
         when (select count(*) from misplaced) > 0
           then 'Some files are not in the folder above: move them there (see files_in_wrong_place below), then run this again.'
         when coalesce(k.identity -> 'presenter' ->> 'enabled', 'false') <> 'true'
           then 'Upload your recording and clips to the folder above, then run this again.'
         when k.identity -> 'presenter' ->> 'voiceAssetId' is null
           then 'Saved. Add your voice recording to the folder and run this again.'
         else 'Saved. The looks are prepared when the app is running (about an hour and a quarter each).'
       end as next_step,
       (select string_agg(name, ', ' order by name) from (select name from misplaced order by name limit 25) x)
         as files_in_wrong_place_names
from public.brands b
left join public.brand_kits k on k.brand_id = b.id
order by b.created_at;
