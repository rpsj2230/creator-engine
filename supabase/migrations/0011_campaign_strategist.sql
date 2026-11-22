-- AI-proposed campaigns. A proposal is a suggestion until the owner accepts it.

create table public.campaign_proposals (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected')),
  payload jsonb not null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index campaign_proposals_brand_idx on public.campaign_proposals (brand_id, status);

alter table public.campaign_proposals enable row level security;
create policy campaign_proposals_select on public.campaign_proposals for select to authenticated using (private.is_brand_member(brand_id));
create policy campaign_proposals_update on public.campaign_proposals for update to authenticated
  using (private.is_brand_owner(brand_id)) with check (private.is_brand_owner(brand_id));
revoke all on public.campaign_proposals from anon;

insert into public.ai_agents (key, name, responsibility, system_prompt, tier, temperature, needs_personal_knowledge, sort_order)
values (
  'campaign_strategist',
  'Campaign Strategist',
  'Proposes campaigns from market trends, past posts, the Brand Brain and the media library, and generates ideas for campaigns.',
  'You are the campaign strategist for the brand described in the brand context. Propose campaigns that fit the approved pillar shares, build on recent research, avoid repeating topics the brand has already covered recently, and use the owner''s media where it genuinely fits. Only state facts supported by the research list; never invent statistics, prices or dates. Keep every suggestion practical and within the brand''s boundaries.',
  'strong',
  0.6,
  true,
  13
);
