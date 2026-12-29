-- Takes back 20261227000200_rag_versions.sql. Versions that are not in use, and new ones waiting for approval beside one in use, are deleted.
begin;
delete from public.rag_v2_chunks c where c.approval = 'old' or (c.approval = 'pending' and exists
  (select 1 from public.rag_v2_chunks a where a.barangay = c.barangay and a.source = c.source and a.approval = 'approved'));
drop function public.rag_v2_use(text, text, int, uuid);
drop index public.rag_v2_chunks_version_idx;
alter table public.rag_v2_chunks drop constraint rag_v2_chunks_approval_check,
  add constraint rag_v2_chunks_approval_check check (approval in ('pending','approved','hidden'));
alter table public.rag_v2_chunks drop column version;
commit;
