-- Optional: fast fact selection once Personal knowledge is large (tens of
-- thousands of facts). The app works without it; with it, choosing the facts
-- for a post (by topic tag and by words) stays quick however many there are.
-- Safe to run more than once.

-- Topic tags and the core profile ("topic:housing", "core") are matched with
-- array overlap/contains.
create index if not exists personal_knowledge_tags_idx
  on public.personal_knowledge using gin (tags);

-- Matching a post's words against the facts (the same expression the app's
-- search uses, so Postgres can use the index).
create index if not exists personal_knowledge_body_search_idx
  on public.personal_knowledge using gin (to_tsvector('english', body));

-- Verified facts of a brand, newest first (the default candidates).
create index if not exists personal_knowledge_brand_verified_idx
  on public.personal_knowledge (brand_id, verified, updated_at desc);
