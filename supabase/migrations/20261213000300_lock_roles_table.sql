-- Boses Bantay: close the write hole on public.roles.
--
-- Found during the Phase 0 schema check (2026-12-13): public.roles had row
-- level security OFF while anon and authenticated held INSERT/UPDATE/DELETE.
-- Because the anon key ships inside the app, anyone could rename a role
-- (for example "Residente" -> "System Administrator") and bb_current_role(),
-- which grants access by role name, would then treat every resident as admin.
--
-- After this migration:
--   * everyone can still READ roles (the existing "Allow public read access
--     to roles" policy; the Web Admin and sign-up only ever select from it)
--   * nobody except service_role / the database owner can change roles
-- No rows are changed.

alter table public.roles enable row level security;

revoke insert, update, delete, truncate, references, trigger
  on table public.roles from public, anon, authenticated;

grant select on table public.roles to anon, authenticated;

-- Keep a read policy even if the old one is ever renamed or dropped.
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'roles' and cmd in ('SELECT', 'ALL')
  ) then
    create policy bb_roles_public_read on public.roles for select to anon, authenticated using (true);
  end if;
end;
$$;
