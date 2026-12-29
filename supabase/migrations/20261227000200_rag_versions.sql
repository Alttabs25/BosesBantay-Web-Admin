-- APPLIED to the live database on 2026-12-27 (approved by paul). Barangay Bot: documents keep their versions, and staff choose the one in use.
-- Adds ONE column (every existing part becomes version 1), one more approval value ('old': kept, never searched) and one function.
-- The search functions and policies are not changed: they already read 'approved' only. No row is deleted.
-- Rollback: supabase/rollback/20261227000200_rag_versions_down.sql
begin;
alter table public.rag_v2_chunks add column version int not null default 1;
alter table public.rag_v2_chunks drop constraint rag_v2_chunks_approval_check,
  add constraint rag_v2_chunks_approval_check check (approval in ('pending','approved','hidden','old'));
create index rag_v2_chunks_version_idx on public.rag_v2_chunks (barangay, source, version);

-- Puts one version of a document in use, and every other version of it out of use, in one step.
create function public.rag_v2_use(p_barangay text, p_source text, p_version int, p_by uuid default null)
returns int language plpgsql set search_path = public, pg_catalog as $$
declare parts int;
begin
  perform pg_advisory_xact_lock(hashtext(p_barangay || '/' || p_source));
  if not exists (select 1 from public.rag_v2_chunks where barangay = p_barangay and source = p_source and version = p_version and approval <> 'hidden') then return 0; end if;
  update public.rag_v2_chunks set approval = 'old' where barangay = p_barangay and source = p_source and approval = 'approved' and version <> p_version;
  update public.rag_v2_chunks set approval = 'approved', approved_at = now(), approved_by = coalesce(p_by, approved_by)
   where barangay = p_barangay and source = p_source and version = p_version and approval <> 'hidden';
  get diagnostics parts = row_count;
  return parts;
end $$;
revoke all on function public.rag_v2_use(text, text, int, uuid) from public, anon, authenticated;
grant execute on function public.rag_v2_use(text, text, int, uuid) to service_role;
commit;
