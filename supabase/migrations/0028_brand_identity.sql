-- The wider brand identity on the Brand Kit: logo variants, a fuller palette,
-- voice and messaging rules, brand hashtags, a caption sign-off, imagery style,
-- social profiles and legal lines. One JSON document, read and checked by the
-- app (src/lib/brand-kit/identity.ts); empty means nothing is set.
alter table public.brand_kits
  add column if not exists identity jsonb not null default '{}'::jsonb;
