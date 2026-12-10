-- The owner as presenter: graphics cards for the lip-sync.
--
-- The presenter workflow (.github/workflows/presenter.yml) first tries free
-- graphics cards, in this order: Modal, Kaggle, Google Colab (each only when
-- its keys are set as repository secrets). GitHub's own runners take over
-- whatever they do not make (src/lib/media/presenter-gpu-core.ts).
--
-- presenter_gpu_runs: one row per run on a provider, to keep within each
-- provider's free allowance, to rest a provider after a failure, and to see
-- what each one made. A part taken by a graphics card carries the run and a
-- lease: when the lease runs out, or the run is ended, the part is offered
-- again (to the next provider or to GitHub).
--
-- Only the server reads or writes these. Run once in Supabase → SQL Editor,
-- after 0040. Safe to run again. Until it is run, everything works as before
-- on GitHub's runners alone.

alter table public.presenter_lipsync_parts
  add column if not exists provider text,
  add column if not exists gpu_run_id uuid,
  add column if not exists lease_until timestamptz,
  -- Where the part's file was to be uploaded: a graphics card's report is
  -- accepted only for that file.
  add column if not exists output_path text,
  add column if not exists output_target_id text;

create table if not exists public.presenter_gpu_runs (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('modal', 'kaggle', 'colab')),
  status text not null default 'starting' check (status in ('starting', 'working', 'finished', 'failed')),
  started_at timestamptz not null default now(),
  -- The last time the run took or reported a part.
  seen_at timestamptz,
  ended_at timestamptz,
  parts integer not null default 0,
  error text
);

create index if not exists presenter_gpu_runs_started_idx on public.presenter_gpu_runs (started_at desc);
create index if not exists presenter_lipsync_parts_gpu_run_idx on public.presenter_lipsync_parts (gpu_run_id) where gpu_run_id is not null;

alter table public.presenter_gpu_runs enable row level security;
revoke all on table public.presenter_gpu_runs from anon, authenticated;
