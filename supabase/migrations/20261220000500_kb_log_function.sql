-- Boses Bantay knowledge base v2, part 5: lets the chatbot (signed-in residents) record WHAT happened, never who asked.
-- Question text is stored only when nothing in the documents answers it, and is erased after 30 days by kb_purge_query_log().
-- Rollback: supabase/rollback/20261220000500_kb_log_function_down.sql
create or replace function public.kb_log_query(
  p_outcome text, p_language text, p_section_ids uuid[], p_latency_ms int, p_question text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.role() not in ('authenticated', 'service_role') then return; end if;
  if p_outcome not in ('answered', 'not_documented', 'out_of_scope', 'error') then return; end if;
  insert into public.kb_query_log (language, outcome, section_ids, latency_ms, question_text)
  values (left(coalesce(p_language, ''), 20), p_outcome, coalesce(p_section_ids, '{}'), p_latency_ms,
          case when p_outcome = 'not_documented' then left(coalesce(p_question, ''), 300) end);
end $$;
revoke all on function public.kb_log_query(text, text, uuid[], int, text) from public, anon;
grant execute on function public.kb_log_query(text, text, uuid[], int, text) to authenticated, service_role;
