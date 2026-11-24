-- A published post keeps its words locked, but its calendar date, channels
-- and music can still change (so a post published without a date can take
-- the day it went out). Before this, the rule that only approved posts may
-- become published also refused every change to a post already published.
-- Safe to run more than once.

create or replace function private.guard_content_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_words_changed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status in ('approved', 'published') then
      raise exception 'New content cannot start as approved or published';
    end if;
    return new;
  end if;

  v_words_changed := new.title is distinct from old.title
    or new.hook is distinct from old.hook
    or new.script is distinct from old.script
    or new.caption is distinct from old.caption
    or new.hashtags is distinct from old.hashtags;

  if old.status = 'published' and (v_words_changed or new.status is distinct from old.status) then
    raise exception 'Published content cannot be changed';
  end if;

  if new.status = 'published' and old.status not in ('approved', 'published') then
    raise exception 'Only approved content can be published';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if (select auth.uid()) is null or not private.is_brand_owner(new.brand_id) then
      raise exception 'Only the brand owner can approve content';
    end if;
    if v_words_changed then
      raise exception 'Save changes before approving';
    end if;
    if length(trim(new.script)) = 0 and length(trim(new.caption)) = 0 then
      raise exception 'Empty content cannot be approved';
    end if;
    if new.quality_blocked then
      raise exception 'Content with a blocking quality issue cannot be approved';
    end if;
    if new.quality_score is not null and new.quality_score < 85 then
      raise exception 'Content scoring under 85 cannot be approved';
    end if;
    new.approved_by := (select auth.uid());
    new.approved_at := now();
    new.rejection_reason := null;
  elsif old.status = 'approved' and new.status = 'approved' and v_words_changed then
    -- A material change after approval needs a fresh approval, and the old
    -- review no longer describes the new words.
    new.status := 'ready_for_approval';
    new.approved_by := null;
    new.approved_at := null;
    new.quality_score := null;
    new.quality_summary := null;
    new.quality_blocked := false;
  elsif new.status <> 'approved' and old.status = 'approved' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;
