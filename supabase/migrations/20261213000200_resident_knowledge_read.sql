-- Boses Bantay Phase 1: let signed-in residents read the Barangay-Bot
-- knowledge index, so host computers no longer need the service-role key.
--
-- What changes:
--   * signed-in users (role "authenticated") may SELECT public.rag_documents
--     (the published barangay knowledge-base passages the bot answers from)
--   * signed-in users may EXECUTE public.match_rag_documents (the search the
--     gateway runs; it is SECURITY INVOKER, so the read policy below applies)
-- What does not change:
--   * anonymous (logged-out) access stays denied, as verify_schema.sql expects
--   * nobody but service_role can insert, update or delete documents
--   * the newer bb_search_* tables and functions are untouched
--
-- Review note: rag_documents should only ever hold material meant for the
-- public bot. Do not index internal or personal documents into it.

grant select on table public.rag_documents to authenticated;

drop policy if exists bb_rag_documents_read_signed_in on public.rag_documents;
create policy bb_rag_documents_read_signed_in
  on public.rag_documents
  for select
  to authenticated
  using (true);

-- Grant on every overload of match_rag_documents, whatever schema its vector
-- argument type lives in (public or extensions).
do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = 'match_rag_documents'
  loop
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
