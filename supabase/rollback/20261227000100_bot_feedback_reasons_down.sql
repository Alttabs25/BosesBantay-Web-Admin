-- Takes back 20261227000100_bot_feedback_reasons.sql. The reasons and the staff checks saved since then are lost.
begin;
drop function public.bot_mark_answer(text[], boolean, text);
create or replace function public.bot_rate_question(p_id text, p_value text) returns boolean
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if p_value is null or p_value not in ('up','down') then raise exception 'Unknown rating.' using errcode = '22023'; end if;
  update public.bot_questions set feedback = p_value where id = p_id;
  return found;
end $$;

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
  update public.bot_questions set feedback = 'up' where barangay = f.barangay and lower(question) = lower(f.question) and feedback = 'down';
  return true;
end $$;
alter table public.bot_questions drop column reason, drop column checked_at;
commit;
