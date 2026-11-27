-- Slide images for carousel and image posts.
--
-- A carousel post gets one branded image per slide and an image post gets one,
-- drawn by the render worker from the post's own words. These columns hold the
-- state of that job and the finished images, in slide order.
--   slides_status: none      the post has no slides (a video or a text post)
--                  pending   waiting for the worker
--                  rendering being drawn now
--                  ready     slide_asset_ids holds the images
--                  failed    slides_error says why
alter table public.content_items
  add column if not exists slides_status text not null default 'none',
  add column if not exists slides_error text,
  add column if not exists slide_asset_ids uuid[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_slides_status_check') then
    alter table public.content_items
      add constraint content_items_slides_status_check
      check (slides_status in ('none', 'pending', 'rendering', 'ready', 'failed'));
  end if;
end $$;

-- The worker asks for the oldest waiting post.
create index if not exists content_items_slides_pending_idx
  on public.content_items (updated_at)
  where slides_status = 'pending';

-- Posts that already exist and should have slides are queued, so their images
-- are made on the worker's next run without anyone having to ask.
update public.content_items
   set slides_status = 'pending'
 where slides_status = 'none'
   and format in ('carousel', 'image')
   and length(trim(script)) > 0
   and status <> 'published';
