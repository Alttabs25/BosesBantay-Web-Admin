-- Boses Bantay knowledge base v2, part 7: kb_search also returns the approved (live) Tagalog summary of each section,
-- so Tagalog answers can quote staff-approved wording instead of translating on the fly. Read-only; same inputs.
-- The return type changes, so the function is dropped and recreated in one transaction.
-- Rollback: supabase/rollback/20261220000700_kb_search_tagalog_down.sql (restores the previous kb_search).
begin;
drop function if exists public.kb_search(vector, text, int);
create or replace function public.kb_search(
  query_embedding vector(768), query_text text, match_sections int default 4
) returns table (
  section_id uuid, document_title text, heading text, context_header text, content text,
  is_sample boolean, page_start int, score real, best_similarity real, summary_tl text
) language sql stable set search_path = public, extensions, pg_catalog as $$
  with vec as (
    select u.id, u.section_id, u.search_weight, 1 - (u.embedding <=> query_embedding) as sim,
           row_number() over (order by u.embedding <=> query_embedding) as rnk
      from public.kb_search_units u
     where u.is_live
     order by u.embedding <=> query_embedding
     limit 40
  ), lex as (
    select u.id, u.section_id, u.search_weight,
           row_number() over (order by ts_rank(u.fts, plainto_tsquery('simple', query_text)) desc) as rnk
      from public.kb_search_units u
     where u.is_live and u.fts @@ plainto_tsquery('simple', query_text)
     order by ts_rank(u.fts, plainto_tsquery('simple', query_text)) desc
     limit 40
  ), fused as (
    select id, section_id, search_weight, sim, 1.0 / (5 + rnk) as part from vec
    union all
    select id, section_id, search_weight, null::float, 1.0 / (5 + rnk) from lex
  ), per_section as (
    select f.section_id, sum(f.part * f.search_weight) as sc, max(f.sim) as best
      from fused f group by f.section_id
  )
  select s.id, d.title, s.heading, s.context_header, s.content, d.is_sample, s.page_start,
         (p.sc * s.search_weight)::real, coalesce(p.best, 0)::real,
         (select t.content from public.kb_search_units t where t.section_id = s.id and t.kind = 'summary' and t.language = 'tl' and t.is_live limit 1)
    from per_section p
    join public.kb_sections s on s.id = p.section_id
    join public.kb_document_versions v on v.id = s.version_id
    join public.kb_documents d on d.id = v.document_id
   order by p.sc * s.search_weight desc
   limit greatest(1, least(match_sections, 8));
$$;
revoke all on function public.kb_search(vector, text, int) from public, anon;
grant execute on function public.kb_search(vector, text, int) to authenticated, service_role;
commit;
