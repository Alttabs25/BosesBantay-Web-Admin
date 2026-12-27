-- APPLIED to the live database on 2026-12-26 (approved by paul).
-- Keeps the bot's full answers, so staff can check a long one (approved by paul, 2026-12-26). Before, only 300 characters were kept.
-- Changes one length limit on public.bot_questions. No row, policy, grant or other table is changed.
-- Rollback: supabase/rollback/20261226000200_bot_full_answers_down.sql
begin;
alter table public.bot_questions drop constraint bot_questions_answer_check;
alter table public.bot_questions add constraint bot_questions_answer_check check (length(answer) <= 8000);
commit;
