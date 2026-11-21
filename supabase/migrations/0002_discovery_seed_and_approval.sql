-- Brand Discovery question bank (global templates) and the atomic approval
-- routine for brand documents.

insert into public.discovery_questions (stage, stage_order, sort_order, key, prompt, help_text, answer_type, options) values
  ('Brand basics', 1, 1, 'mission', 'In one or two sentences, why does this brand exist?', 'What should change for your audience because this brand exists?', 'long_text', null),
  ('Brand basics', 1, 2, 'owner_background', 'Who is behind the brand, and what gives you the right to talk about these topics?', 'Your profession, where you live, relevant experience. Only what you are comfortable sharing publicly.', 'long_text', null),
  ('Brand basics', 1, 3, 'positioning', 'What should people say this brand is known for?', null, 'long_text', null),
  ('Brand basics', 1, 4, 'existing_channels', 'List any existing channels or pages for this brand (links).', 'Past content is treated as evidence, not as your future direction.', 'long_text', null),

  ('Audience', 2, 1, 'primary_audience', 'Who is the main audience?', 'Country, age range, occupation, life stage.', 'long_text', null),
  ('Audience', 2, 2, 'audience_problems', 'What questions or problems does this audience have that you can help with?', null, 'long_text', null),
  ('Audience', 2, 3, 'audience_level', 'How technical is the audience?', null, 'single_choice', '["Complete beginners", "Some familiarity", "Mixed", "Advanced"]'),
  ('Audience', 2, 4, 'secondary_audience', 'Is there a secondary audience worth serving?', null, 'long_text', null),

  ('Language and voice', 3, 1, 'languages', 'Which languages should content use?', 'Choose every language you want; the primary one is set on the brand.', 'multi_choice', '["English", "Hindi", "Hinglish", "Other"]'),
  ('Language and voice', 3, 2, 'tone', 'How should the brand sound?', null, 'multi_choice', '["Friendly", "Practical", "Honest and direct", "Humorous", "Calm and reassuring", "Energetic", "Professional"]'),
  ('Language and voice', 3, 3, 'voice_examples', 'Name creators or pieces of content whose style you like, and say why.', null, 'long_text', null),
  ('Language and voice', 3, 4, 'voice_avoid', 'What style or wording should the brand never use?', 'For example: hype, clickbait, heavy jargon.', 'long_text', null),

  ('Content direction', 4, 1, 'pillar_priorities', 'Which content areas matter most, and in what balance?', 'The exact shares are edited in Brand Brain under Content pillars.', 'long_text', null),
  ('Content direction', 4, 2, 'formats', 'Which formats do you want to publish?', null, 'multi_choice', '["Short vertical video", "Long video", "Carousel", "Single image", "Stories", "Text post"]'),
  ('Content direction', 4, 3, 'platforms', 'Which platforms should the brand be on?', null, 'multi_choice', '["YouTube", "Instagram", "Facebook", "WhatsApp", "LinkedIn", "X", "Other"]'),
  ('Content direction', 4, 4, 'monthly_volume', 'Roughly how many pieces of content per month feel right?', null, 'text', null),

  ('Boundaries', 5, 1, 'excluded_topics', 'Which topics must the brand never cover?', null, 'long_text', null),
  ('Boundaries', 5, 2, 'sensitive_rules', 'Any rules for sensitive subjects such as immigration, tax, finance or legal matters?', 'For example: official sources only, always add a date and a disclaimer.', 'long_text', null),
  ('Boundaries', 5, 3, 'privacy_limits', 'What about your personal life, employer or family is off limits?', null, 'long_text', null),
  ('Boundaries', 5, 4, 'on_camera', 'How do you want to appear in content?', null, 'single_choice', '["My face and my voice", "My voice only", "Occasional personal clips", "Fully faceless"]'),

  ('Personal experience', 6, 1, 'personal_stories', 'Which real experiences of yours can the brand draw on?', 'These go into the Personal Knowledge Library. The system never invents experiences beyond what you provide.', 'long_text', null),
  ('Personal experience', 6, 2, 'strong_opinions', 'What opinions do you hold strongly on these topics?', null, 'long_text', null),
  ('Personal experience', 6, 3, 'time_available', 'How much time per week can you give to reviewing and approving content?', null, 'single_choice', '["Under 1 hour", "1 to 2 hours", "3 to 5 hours", "More than 5 hours"]'),

  ('Business goals', 7, 1, 'business_goal', 'What does success look like in 12 months?', 'Audience size, income, opportunities.', 'long_text', null),
  ('Business goals', 7, 2, 'revenue_streams', 'Which income sources are you open to?', null, 'multi_choice', '["Platform ad revenue", "Affiliate links", "Sponsorships", "Digital products", "Courses", "Consulting or leads"]'),
  ('Business goals', 7, 3, 'monetisation_limits', 'What would you refuse to promote, even for money?', null, 'long_text', null),
  ('Business goals', 7, 4, 'monthly_budget', 'What is the monthly budget for tools and AI?', null, 'text', null);

-- Approving a brand document supersedes the previously approved version of
-- the same kind in one transaction and records the change. Runs with the
-- caller's rights, so row-level security and the owner-only guard apply.
create or replace function public.approve_brand_document(p_document uuid, p_reason text default null)
returns public.brand_documents
language plpgsql security invoker set search_path = '' as $$
declare
  v_doc public.brand_documents;
  v_prev public.brand_documents;
begin
  select * into v_doc from public.brand_documents where id = p_document for update;
  if not found then
    raise exception 'Document not found';
  end if;
  if v_doc.status not in ('draft', 'proposed') then
    raise exception 'Only a draft or proposed document can be approved';
  end if;

  select * into v_prev from public.brand_documents
    where brand_id = v_doc.brand_id and kind = v_doc.kind and status = 'approved'
    for update;
  if found then
    update public.brand_documents set status = 'superseded' where id = v_prev.id;
  end if;

  update public.brand_documents
    set status = 'approved', approved_by = (select auth.uid()), approved_at = now(),
        reason = coalesce(p_reason, reason)
    where id = v_doc.id
    returning * into v_doc;

  -- A constitution approval also confirms the pillars and audiences that
  -- were waiting for the owner's decision.
  if v_doc.kind = 'constitution' then
    update public.content_pillars
      set status = 'approved', provenance = 'approved_decision'
      where brand_id = v_doc.brand_id and status in ('draft', 'proposed');
    update public.audiences
      set status = 'approved', provenance = 'approved_decision'
      where brand_id = v_doc.brand_id and status in ('draft', 'proposed');
  end if;

  insert into public.memory_changes
    (brand_id, entity_type, entity_id, field, previous_value, new_value, source, reason,
     approval_status, changed_by, approved_by)
  values
    (v_doc.brand_id, 'brand_document:' || v_doc.kind, v_doc.id, 'approved_version',
     case when v_prev.id is null then null else jsonb_build_object('version', v_prev.version, 'id', v_prev.id) end,
     jsonb_build_object('version', v_doc.version, 'id', v_doc.id),
     'owner_approval', p_reason, 'approved', (select auth.uid()), (select auth.uid()));

  return v_doc;
end $$;

revoke all on function public.approve_brand_document(uuid, text) from public, anon;
grant execute on function public.approve_brand_document(uuid, text) to authenticated;
