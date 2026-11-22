-- Focus on quality: run every built-in agent on a strong model.
update public.ai_agents set tier = 'strong' where brand_id is null;
