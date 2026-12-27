-- Removes the Barangay Bot question log and everything saved in it.
begin;
drop function if exists public.bot_rate_question(text, text);
drop table if exists public.bot_questions;
commit;
