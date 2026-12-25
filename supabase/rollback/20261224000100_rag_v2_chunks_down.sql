-- Undo: removes only the v2 table and function.
begin;
drop function if exists public.rag_v2_search(vector, text, text, int);
drop table if exists public.rag_v2_chunks;
commit;
