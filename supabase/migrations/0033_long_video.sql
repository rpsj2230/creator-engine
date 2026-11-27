-- Long YouTube videos (6 to 9 minutes, landscape): a fifth post format.
alter table public.content_items drop constraint if exists content_items_format_check;
alter table public.content_items
  add constraint content_items_format_check
  check (format in ('short_video', 'long_video', 'carousel', 'image', 'text'));
