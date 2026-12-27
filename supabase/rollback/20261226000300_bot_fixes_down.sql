-- Removes the fixes and their history. The bot then answers every question from the documents again.
begin;
drop function public.bot_fix_open(text[], text), public.bot_fix_answer(uuid, text), public.bot_fix_approve(uuid), public.bot_fix_close(uuid, boolean), public.bot_fix_reopen(uuid), public.bot_fix_note(text);
drop table public.bot_fixes;
update public.bot_questions set outcome = 'failed', got = 'failed' where outcome = 'held' or got = 'held';
alter table public.bot_questions drop constraint bot_questions_outcome_check, drop constraint bot_questions_got_check;
alter table public.bot_questions add constraint bot_questions_outcome_check check (outcome in ('answered','not_in_documents','failed','smalltalk','urgent')),
  add constraint bot_questions_got_check check (got in ('answered','not_in_documents','failed','smalltalk'));
commit;
