-- Removes the history of document line updates, with every row in it. Versions of documents made by updates stay as they are.
begin;
drop table if exists public.bot_updates;
drop function if exists public.bot_updates_keep();
commit;
