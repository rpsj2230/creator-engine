-- Per-model call priority, so the strongest model is tried first within a provider.
alter table public.ai_models add column if not exists priority integer not null default 100;
create index if not exists ai_models_priority_idx on public.ai_models (provider_id, priority);
