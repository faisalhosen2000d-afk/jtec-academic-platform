alter table public.notices
  add column if not exists ai_summary_en text,
  add column if not exists ai_summary_bn text;