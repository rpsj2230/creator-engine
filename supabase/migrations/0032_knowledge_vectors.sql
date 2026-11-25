-- Meaning search for Personal knowledge (pgvector). Optional: run it once in
-- Supabase → SQL Editor when you want meaning search (Settings → Personal
-- knowledge search). Each fact gets a "meaning fingerprint" (an embedding),
-- so a post about "the year I arrived" finds the fact "moved in 2019" even
-- with no shared words. Safe to run more than once.

create extension if not exists vector with schema extensions;

alter table public.personal_knowledge add column if not exists embedding extensions.vector(1024);
-- When the fingerprint was made; a fact edited since then is made again.
alter table public.personal_knowledge add column if not exists embedded_at timestamptz;

create index if not exists personal_knowledge_embedding_idx
  on public.personal_knowledge using hnsw (embedding extensions.vector_cosine_ops);

-- The facts of a brand closest in meaning to a fingerprint, closest first.
create or replace function public.match_personal_knowledge(p_brand uuid, p_embedding extensions.vector(1024), p_count int default 60)
returns table (id uuid, kind public.knowledge_kind, title text, body text, tags text[], created_at timestamptz, updated_at timestamptz, similarity double precision)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select k.id, k.kind, k.title, k.body, k.tags, k.created_at, k.updated_at, 1 - (k.embedding <=> p_embedding) as similarity
  from public.personal_knowledge k
  where k.brand_id = p_brand and k.verified and k.embedding is not null
  order by k.embedding <=> p_embedding
  limit greatest(1, least(p_count, 200));
$$;

revoke all on function public.match_personal_knowledge(uuid, extensions.vector, int) from public, anon, authenticated;
grant execute on function public.match_personal_knowledge(uuid, extensions.vector, int) to service_role;
