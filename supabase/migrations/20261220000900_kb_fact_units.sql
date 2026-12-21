-- Facts search: lets a checked fact (for example "Office hours: Monday to Friday, 8:00 AM - 5:00 PM") be a search row,
-- so a question about hours or a fee finds the right section even when that detail sits in a tiny section.
-- Additive: only widens the allowed values of kb_search_units.kind. Nothing is changed or deleted.
-- Rollback: supabase/rollback/20261220000900_kb_fact_units_down.sql
alter table public.kb_search_units drop constraint if exists kb_search_units_kind_check;
alter table public.kb_search_units
  add constraint kb_search_units_kind_check check (kind in ('piece','question','summary','card','fact'));
