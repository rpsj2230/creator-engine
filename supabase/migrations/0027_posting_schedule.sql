-- When posts go out: the audience's time zone, the days to post on and the
-- times of day, per brand. Shape:
--   { "timezone": "Asia/Kolkata", "days": [0,1,2,3,4,5,6],
--     "weekdayTimes": ["20:00","13:00","08:30"], "weekendTimes": ["11:00","20:00"] }
-- Null means "use the defaults for the brand's time zone".
alter table public.brands
  add column if not exists posting_schedule jsonb;
