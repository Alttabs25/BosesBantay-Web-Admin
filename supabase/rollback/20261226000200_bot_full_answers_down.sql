-- Longer answers are cut back to 300 characters first, as the old limit needs.
begin;
alter table public.bot_questions drop constraint bot_questions_answer_check;
update public.bot_questions set answer = left(answer, 300) where length(answer) > 300;
alter table public.bot_questions add constraint bot_questions_answer_check check (length(answer) <= 300);
commit;
