-- Storage pool: one brand can connect several storage targets (Cloudflare R2,
-- Backblaze B2, or any S3-compatible bucket) and the app presents them as one
-- library. Each media asset records the target that holds its file.

create type public.storage_provider as enum ('cloudflare_r2', 'backblaze_b2', 's3_compatible');

create table public.storage_targets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  provider public.storage_provider not null,
  endpoint text not null check (endpoint ~ '^https://[a-z0-9.-]+(:[0-9]+)?$'),
  region text not null default 'auto',
  bucket text not null check (bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'),
  capacity_bytes bigint not null check (capacity_bytes > 0),
  enabled boolean not null default true,
  priority integer not null default 100,
  secret_id uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, name),
  unique (brand_id, endpoint, bucket)
);

alter table public.media_assets add column storage_target_id uuid references public.storage_targets (id) on delete restrict;
create index media_assets_target_idx on public.media_assets (storage_target_id);

alter table public.storage_targets enable row level security;
create policy storage_targets_select on public.storage_targets for select to authenticated using (private.is_brand_member(brand_id));
create policy storage_targets_insert on public.storage_targets for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy storage_targets_update on public.storage_targets for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy storage_targets_delete on public.storage_targets for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.storage_targets from anon;

-- Credentials are stored encrypted in Vault. Only brand owners can write them,
-- and only the server's service role can read them back.
create or replace function public.set_storage_target_secret(p_target uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.storage_targets;
  v_secret uuid;
begin
  select * into v from public.storage_targets where id = p_target;
  if not found or not private.is_brand_owner(v.brand_id) then
    raise exception 'Storage target not found';
  end if;
  if p_secret is null or length(p_secret) < 20 then
    raise exception 'The credentials look incomplete';
  end if;
  if v.secret_id is null then
    v_secret := vault.create_secret(p_secret, 'storage_target_' || p_target::text, 'Storage target credentials');
    update public.storage_targets set secret_id = v_secret where id = p_target;
  else
    perform vault.update_secret(v.secret_id, p_secret);
  end if;
end $$;

create or replace function public.get_storage_target_secret(p_target uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.storage_targets t
  join vault.decrypted_secrets s on s.id = t.secret_id
  where t.id = p_target;
$$;

create or replace function private.drop_storage_target_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;

create trigger storage_targets_drop_secret after delete on public.storage_targets
  for each row execute function private.drop_storage_target_secret();

revoke all on function public.set_storage_target_secret(uuid, text) from public, anon;
grant execute on function public.set_storage_target_secret(uuid, text) to authenticated;
revoke all on function public.get_storage_target_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_storage_target_secret(uuid) to service_role;
