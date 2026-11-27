-- The owner can approve a post as it is, whatever its review score. Before
-- this, the database refused any approval under 85, so "Approve as it is"
-- (Needs me → Fix and approve, and the post page) always failed with
-- "Content scoring under 85 cannot be approved". Only the brand owner can
-- approve at all, and a post with a blocking quality issue is still refused.
--
-- Also: a change the owner asks for at Ready to schedule ("Amend") is
-- approved again by itself once rewritten (the owner approved the script
-- already and asked for this change). That approval is made by the server,
-- which the old rule refused, so amended posts fell back to "Approve posts".
-- It is now accepted, but only while the owner's own change request for
-- that post is open (asked in the last 4 days and not yet done).
-- Safe to run more than once.

create or replace function private.guard_content_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_words_changed boolean;
  v_asker uuid;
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
    if (select auth.uid()) is null then
      select a.actor_id into v_asker
      from public.audit_logs a
      join public.brand_members m on m.brand_id = new.brand_id and m.user_id = a.actor_id and m.role = 'owner'
      where a.entity_id = new.id
        and a.action = 'content.amend'
        and a.created_at > now() - interval '4 days'
        and not exists (
          select 1 from public.audit_logs d
          where d.entity_id = new.id and d.action = 'content.amend_done' and d.id > a.id
        )
      order by a.id desc
      limit 1;
    end if;
    if v_asker is null and ((select auth.uid()) is null or not private.is_brand_owner(new.brand_id)) then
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
    -- A score under 85 no longer blocks: only the owner can approve (checked
    -- above), and "Approve as it is" is the owner's own decision. A post with
    -- a blocking issue (a false or unsafe claim) still cannot be approved.
    new.approved_by := coalesce((select auth.uid()), v_asker);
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
