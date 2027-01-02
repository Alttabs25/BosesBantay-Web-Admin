-- Removes the document ranking, with every rank in it. Documents are not touched.
begin;
drop function if exists public.bot_doc_rank_set(text, text[]);
drop table if exists public.bot_doc_rank;
commit;
