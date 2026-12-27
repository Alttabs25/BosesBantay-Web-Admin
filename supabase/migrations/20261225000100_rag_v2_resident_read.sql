-- Barangay Bot: signed-in users may read APPROVED documents, so the bot also works on computers without the server key.
-- Pending and hidden rows stay visible to staff only. Nobody gains any write access. No data is changed.
-- Rollback: supabase/rollback/20261225000100_rag_v2_resident_read_down.sql
begin;
create policy rag_v2_chunks_approved_read on public.rag_v2_chunks
  for select to authenticated using (approval = 'approved');
commit;
