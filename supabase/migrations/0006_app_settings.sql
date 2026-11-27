-- One row of settings for the whole deployment. Holds the app's public web
-- address, used wherever a full link is needed outside a browser request
-- (scheduled jobs, emails, sign-in callbacks for connected platforms).

create table public.app_settings (
  id boolean primary key default true check (id),
  app_url text check (app_url ~ '^https://[a-z0-9.-]+$'),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (true);

create or replace function private.owns_a_brand()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.brand_members m
    where m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;
grant execute on function private.owns_a_brand() to authenticated;

alter table public.app_settings enable row level security;
create policy app_settings_select on public.app_settings for select to authenticated using (true);
create policy app_settings_update on public.app_settings for update to authenticated
  using (private.owns_a_brand()) with check (private.owns_a_brand());
revoke all on public.app_settings from anon;
