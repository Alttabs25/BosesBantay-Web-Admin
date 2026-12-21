-- Undo of 20261220000900_kb_fact_units.sql. Removes fact rows first (they would break the narrower check), then restores it.
delete from public.kb_search_units where kind = 'fact';
alter table public.kb_search_units drop constraint if exists kb_search_units_kind_check;
alter table public.kb_search_units
  add constraint kb_search_units_kind_check check (kind in ('piece','question','summary','card'));
