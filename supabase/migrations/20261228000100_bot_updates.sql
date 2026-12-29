-- APPLIED to the live database on 2026-12-28 (approved by paul). Barangay Bot: the history of document line updates (who wrote, tested, approved, sent back, returned to the old version).
-- One new table. Only the bot's server key reads and adds rows; no row can be changed or removed, not even by it.
-- No other table, function or policy is touched. Rollback: supabase/rollback/20261228000100_bot_updates_down.sql
begin;
create table public.bot_updates (
  id bigint generated always as identity primary key,
  barangay text not null,
  update_id uuid not null,                       -- the steps of one update share it
  action text not null check (action in ('sent','returned','approved','restored','closed')),
  at timestamptz not null default now(),
  by_id uuid,
  by_name text not null,
  data jsonb not null default '{}'::jsonb        -- the line before and after, the question (personal details removed), test answers, comment
);
create index bot_updates_idx on public.bot_updates (barangay, id);
alter table public.bot_updates enable row level security;
revoke all on public.bot_updates from public, anon, authenticated, service_role;
grant select, insert on public.bot_updates to service_role;
create function public.bot_updates_keep() returns trigger language plpgsql set search_path = public, pg_catalog as $$
begin raise exception 'The history of updates cannot be changed or removed.'; end $$;
create trigger bot_updates_keep before update or delete on public.bot_updates for each row execute function public.bot_updates_keep();
create trigger bot_updates_keep_all before truncate on public.bot_updates for each statement execute function public.bot_updates_keep();
commit;
