-- APPLIED to the live database on 2026-12-26 (approved by paul).
-- Barangay Bot question log, so the Web Admin page shows its numbers even when the bot is off (approved by paul, 2026-12-26).
-- Adds ONE new table and ONE new function. No existing table, policy or row is changed.
-- The bot removes names, numbers and addresses before it writes. A question about danger, abuse or health never has text.
-- Rollback: supabase/rollback/20261226000100_bot_questions_down.sql
begin;
create table public.bot_questions (
  id text primary key check (length(id) between 8 and 40),
  barangay text not null,
  asked_at timestamptz not null,
  topic text not null,
  flag text,                                    -- kind of urgent question
  question text check (length(question) <= 300),
  outcome text not null check (outcome in ('answered','not_in_documents','failed','smalltalk','urgent')),
  got text check (got in ('answered','not_in_documents','failed','smalltalk')),  -- whether an urgent question was answered
  ms int,
  source text not null check (source in ('resident','admin')),
  fees jsonb,
  answer text check (length(answer) <= 300),
  feedback text check (feedback in ('up','down')),
  constraint bot_questions_urgent_has_no_text check (flag is null or (question is null and answer is null and fees is null))
);
create index bot_questions_recent_idx on public.bot_questions (barangay, asked_at);

-- Only the bot (service_role) writes. Officers who may open the Barangay Bot page can read the last 90 days. Residents get nothing.
alter table public.bot_questions enable row level security;
revoke all on public.bot_questions from public, anon, authenticated;
grant select on public.bot_questions to authenticated;
grant select, insert, update, delete on public.bot_questions to service_role;
create policy bot_questions_staff_read on public.bot_questions for select to authenticated
  using (asked_at > now() - interval '90 days' and (select public.kb_is_doc_staff()));

-- The only thing an officer can change: whether an answer was right.
create function public.bot_rate_question(p_id text, p_value text) returns boolean
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if p_value is null or p_value not in ('up','down') then raise exception 'Unknown rating.' using errcode = '22023'; end if;
  update public.bot_questions set feedback = p_value where id = p_id;
  return found;
end $$;
revoke all on function public.bot_rate_question(text, text) from public, anon;
grant execute on function public.bot_rate_question(text, text) to authenticated;
commit;
