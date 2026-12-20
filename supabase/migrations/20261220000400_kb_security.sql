-- Boses Bantay knowledge base v2, part 4 of 4: row-level security, grants, private originals bucket.
-- Residents (authenticated) read only LIVE rows; staff manage; service_role bypasses RLS.
-- Rollback: supabase/rollback/20261220000400_kb_security_down.sql

do $$ declare t text; begin
  foreach t in array array['kb_documents','kb_document_versions','kb_sections','kb_search_units','kb_cards','kb_ingest_jobs','kb_query_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

grant select on public.kb_documents, public.kb_document_versions, public.kb_sections, public.kb_search_units, public.kb_cards, public.kb_ingest_jobs to authenticated;
grant update on public.kb_cards to authenticated;

create or replace function public.kb_is_doc_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.bb_current_role() in ('System Administrator','Punong Barangay (Barangay Captain)','Barangay Secretary');
$$;
revoke all on function public.kb_is_doc_staff() from public, anon;
grant execute on function public.kb_is_doc_staff() to authenticated, service_role;

-- Residents: published content only. Staff: everything.
create policy kb_documents_read on public.kb_documents for select to authenticated using (status = 'published' or public.kb_is_doc_staff());
create policy kb_versions_read on public.kb_document_versions for select to authenticated using (status = 'published' or public.kb_is_doc_staff());
create policy kb_sections_read on public.kb_sections for select to authenticated using (
  public.kb_is_doc_staff() or exists (select 1 from public.kb_document_versions v where v.id = version_id and v.status = 'published'));
create policy kb_units_read on public.kb_search_units for select to authenticated using (is_live or public.kb_is_doc_staff());
create policy kb_cards_read on public.kb_cards for select to authenticated using (
  public.kb_is_doc_staff() or (status = 'approved' and exists (select 1 from public.kb_document_versions v where v.id = version_id and v.status = 'published')));
create policy kb_cards_staff_update on public.kb_cards for update to authenticated using (public.kb_is_doc_staff()) with check (public.kb_is_doc_staff());
create policy kb_jobs_staff_read on public.kb_ingest_jobs for select to authenticated using (public.kb_is_doc_staff());
-- kb_query_log: no policies for authenticated => only service_role (the Services App) reads and writes it.

-- Private bucket for original files. No public access; only service_role (bypasses RLS) and staff.
insert into storage.buckets (id, name, public) values ('kb-originals', 'kb-originals', false) on conflict (id) do nothing;
create policy kb_originals_staff_read on storage.objects for select to authenticated using (bucket_id = 'kb-originals' and public.kb_is_doc_staff());
create policy kb_originals_staff_write on storage.objects for insert to authenticated with check (bucket_id = 'kb-originals' and public.kb_is_doc_staff());
