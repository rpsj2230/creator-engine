-- The owner as presenter: a post's own choice, whatever Settings say.
-- Null follows Settings → Presenter; 'on' shows the owner in this post's
-- video, 'off' leaves them out. The presenter's settings, looks and voice
-- live in the Brand Kit's identity document (no table needed).
alter table public.content_items
  add column if not exists presenter text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_presenter_check') then
    alter table public.content_items
      add constraint content_items_presenter_check check (presenter is null or presenter in ('on', 'off'));
  end if;
end $$;
