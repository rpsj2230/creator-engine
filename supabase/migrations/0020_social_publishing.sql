-- Social publishing: connected accounts (OAuth tokens in Vault) and a publish
-- queue the worker drains on schedule. Direct auto-posting to YouTube and Meta
-- (Facebook Page + Instagram). X is omitted (its API requires a paid tier).

create table public.social_connections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  platform text not null check (platform in ('youtube', 'facebook', 'instagram')),
  account_name text,
  external_id text, -- channel id / page id / ig user id
  secret_id uuid, -- Vault: OAuth tokens as JSON
  enabled boolean not null default true,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (brand_id, platform)
);
alter table public.social_connections enable row level security;
create policy social_connections_select on public.social_connections for select to authenticated using (private.is_brand_member(brand_id));
create policy social_connections_insert on public.social_connections for insert to authenticated with check (private.is_brand_owner(brand_id));
create policy social_connections_update on public.social_connections for update to authenticated using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
create policy social_connections_delete on public.social_connections for delete to authenticated using (private.is_brand_owner(brand_id));
revoke all on public.social_connections from anon;

-- Tokens live in Vault, written by the owner and read only by the service role.
create or replace function public.set_social_secret(p_conn uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.social_connections;
  v_secret uuid;
begin
  select * into v from public.social_connections where id = p_conn;
  if not found or not private.is_brand_owner(v.brand_id) then
    raise exception 'Connection not found';
  end if;
  if p_secret is null or length(p_secret) < 10 then
    raise exception 'The tokens look incomplete';
  end if;
  if v.secret_id is null then
    v_secret := vault.create_secret(p_secret, 'social_' || p_conn::text, 'Social connection tokens');
    update public.social_connections set secret_id = v_secret where id = p_conn;
  else
    perform vault.update_secret(v.secret_id, p_secret);
  end if;
end $$;

create or replace function public.get_social_secret(p_conn uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.social_connections c
  join vault.decrypted_secrets s on s.id = c.secret_id
  where c.id = p_conn;
$$;

create or replace function private.drop_social_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;
create trigger social_connections_drop_secret after delete on public.social_connections
  for each row execute function private.drop_social_secret();

revoke all on function public.set_social_secret(uuid, text) from public, anon;
grant execute on function public.set_social_secret(uuid, text) to authenticated;
revoke all on function public.get_social_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_social_secret(uuid) to service_role;

-- One row per (post, platform): the schedule and outcome of auto-publishing.
create table public.publish_jobs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  content_id uuid not null references public.content_items (id) on delete cascade,
  platform text not null check (platform in ('youtube', 'facebook', 'instagram')),
  status text not null default 'queued' check (status in ('queued', 'publishing', 'published', 'failed', 'canceled')),
  scheduled_at timestamptz not null default now(),
  external_post_id text,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (content_id, platform)
);
create index publish_jobs_due_idx on public.publish_jobs (status, scheduled_at);
create index publish_jobs_brand_idx on public.publish_jobs (brand_id);
alter table public.publish_jobs enable row level security;
create policy publish_jobs_select on public.publish_jobs for select to authenticated using (private.is_brand_member(brand_id));
create policy publish_jobs_insert on public.publish_jobs for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy publish_jobs_update on public.publish_jobs for update to authenticated using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
create policy publish_jobs_delete on public.publish_jobs for delete to authenticated using (private.can_edit_brand(brand_id));
revoke all on public.publish_jobs from anon;
create trigger publish_jobs_set_updated_at before update on public.publish_jobs
  for each row execute function private.set_updated_at();
