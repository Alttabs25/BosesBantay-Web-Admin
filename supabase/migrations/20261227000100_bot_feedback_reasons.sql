-- APPLIED to the live database on 2026-12-27 (approved by paul). Barangay Bot: why an answer was not helpful, and staff checks kept apart from Like.
-- Adds TWO empty columns and one function, and changes two functions so that a staff check no longer counts as a Like. No row is deleted.
-- Rollback: supabase/rollback/20261227000100_bot_feedback_reasons_down.sql
begin;
alter table public.bot_questions
  add column reason text check (reason in ('wrong','incomplete','off_topic','unclear','outdated','tagalog','other')),
  add column checked_at timestamptz;   -- staff compared the answer and it is right. feedback stays what the person who asked said.

-- A new Dislike opens the answer again. The reason goes with a Dislike only.
create or replace function public.bot_rate_question(p_id text, p_value text) returns boolean
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if p_value is null or p_value not in ('up','down') then raise exception 'Unknown rating.' using errcode = '22023'; end if;
  update public.bot_questions set feedback = p_value, reason = case when p_value = 'down' then reason end,
    checked_at = case when p_value = 'down' then null else checked_at end where id = p_id;
  return found;
end $$;

-- "Yes, it is right", and the reason of a staff Dislike.
create function public.bot_mark_answer(p_ids text[], p_right boolean default true, p_reason text default null) returns boolean
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if p_right then update public.bot_questions set checked_at = now() where id = any(p_ids);
  else update public.bot_questions set reason = p_reason where id = any(p_ids) and feedback = 'down' and source = 'admin'; end if;
  return found;
end $$;
revoke all on function public.bot_mark_answer(text[], boolean, text) from public, anon;
grant execute on function public.bot_mark_answer(text[], boolean, text) to authenticated;

create or replace function public.bot_fix_close(p_id uuid, p_right boolean default false) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
declare f public.bot_fixes;
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if exists (select 1 from public.bot_fixes where id = p_id and status = 'open' and answer is not null and not approved and not p_right) then
    raise exception 'The written answer is still waiting for approval.' using errcode = '22023'; end if;
  update public.bot_fixes set status = case when p_right then 'right' else 'fixed' end, changed_at = now(),
    history = history || public.bot_fix_note(case when p_right then 'Marked it correct after all' else 'Closed it as fixed' end)
    where id = p_id and status = 'open' returning * into f;
  if f.id is null then return false; end if;
  update public.bot_questions set checked_at = now() where barangay = f.barangay and lower(question) = lower(f.question) and feedback = 'down';
  return true;
end $$;
commit;
