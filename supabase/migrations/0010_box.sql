-- Box as a storage target. Box rotates its refresh token on every use, so the
-- server must be able to save the renewed token without a user session.

alter type public.storage_provider add value if not exists 'box';

create or replace function public.set_storage_target_secret_service(p_target uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_secret_id uuid;
  v_new uuid;
begin
  select secret_id into v_secret_id from public.storage_targets where id = p_target;
  if not found then
    raise exception 'Storage target not found';
  end if;
  if v_secret_id is null then
    v_new := vault.create_secret(p_secret, 'storage_target_' || p_target::text, 'Storage target credentials');
    update public.storage_targets set secret_id = v_new where id = p_target;
  else
    perform vault.update_secret(v_secret_id, p_secret);
  end if;
end $$;

revoke all on function public.set_storage_target_secret_service(uuid, text) from public, anon, authenticated;
grant execute on function public.set_storage_target_secret_service(uuid, text) to service_role;
