-- Background generation queue, and the richer campaign brief the writer uses.

alter table public.campaigns
  add column if not exists audience text,
  add column if not exists key_points text,
  add column if not exists examples text,
  add column if not exists avoid_notes text,
  add column if not exists call_to_action text;

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  content_id uuid not null unique references public.content_items (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting', 'done', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index generation_jobs_due_idx on public.generation_jobs (status, next_attempt_at);

alter table public.generation_jobs enable row level security;
create policy generation_jobs_select on public.generation_jobs for select to authenticated using (private.is_brand_member(brand_id));
create policy generation_jobs_insert on public.generation_jobs for insert to authenticated with check (private.can_edit_brand(brand_id));
create policy generation_jobs_update on public.generation_jobs for update to authenticated
  using (private.can_edit_brand(brand_id)) with check (private.can_edit_brand(brand_id));
revoke all on public.generation_jobs from anon;
