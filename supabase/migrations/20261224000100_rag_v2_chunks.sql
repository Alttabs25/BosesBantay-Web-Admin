-- APPLIED to the live database on 2026-12-24 (approved by paul).
-- Adds ONE new table and ONE new function. rag_documents, match_rag_documents and every kb_* table
-- (nomic, 768 dimensions) are not touched.
-- Rollback: supabase/rollback/20261224000100_rag_v2_chunks_down.sql
begin;
create extension if not exists vector with schema extensions;
set local search_path = public, extensions, pg_catalog;

create table public.rag_v2_chunks (
  id uuid primary key default gen_random_uuid(),
  barangay text not null,                       -- every search is limited to one barangay
  source text not null,                         -- file name
  page int,
  heading text,
  content text not null,
  embedding vector(1024) not null,              -- bge-m3
  fts tsvector generated always as (to_tsvector('simple', content)) stored,
  approval text not null default 'pending' check (approval in ('pending','approved','hidden')),
  is_sample boolean not null default false,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create index rag_v2_chunks_barangay_idx on public.rag_v2_chunks (barangay, source);
create index rag_v2_chunks_embedding_idx on public.rag_v2_chunks using hnsw (embedding vector_cosine_ops) where approval = 'approved';
create index rag_v2_chunks_fts_idx on public.rag_v2_chunks using gin (fts);

-- Row-level security: residents get nothing directly; staff can read; only service_role (the local prototype) writes.
alter table public.rag_v2_chunks enable row level security;
revoke all on public.rag_v2_chunks from public, anon, authenticated;
grant select on public.rag_v2_chunks to authenticated;
create policy rag_v2_chunks_staff_read on public.rag_v2_chunks for select to authenticated using (public.kb_is_doc_staff());

-- Hybrid search (meaning + keyword, reciprocal-rank fusion). Only APPROVED chunks of the requested barangay.
create or replace function public.rag_v2_search(
  query_embedding vector(1024), query_text text, p_barangay text, match_count int default 8
) returns table (id uuid, source text, page int, heading text, content text, score real)
language sql stable set search_path = public, extensions, pg_catalog as $$
  with vec as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rnk
      from public.rag_v2_chunks c
     where c.approval = 'approved' and c.barangay = p_barangay
     order by c.embedding <=> query_embedding limit 40
  ), lex as (
    select c.id, row_number() over (order by ts_rank(c.fts, plainto_tsquery('simple', query_text)) desc) as rnk
      from public.rag_v2_chunks c
     where c.approval = 'approved' and c.barangay = p_barangay and c.fts @@ plainto_tsquery('simple', query_text)
     order by ts_rank(c.fts, plainto_tsquery('simple', query_text)) desc limit 40
  ), fused as (
    select id, 1.0 / (60 + rnk) as part from vec
    union all
    select id, 0.6 / (60 + rnk) from lex   -- meaning counts a bit more than keywords, as in the prototype
  )
  select c.id, c.source, c.page, c.heading, c.content, sum(f.part)::real
    from fused f join public.rag_v2_chunks c on c.id = f.id
   group by c.id order by sum(f.part) desc
   limit greatest(1, least(match_count, 16));
$$;
revoke all on function public.rag_v2_search(vector, text, text, int) from public, anon;
grant execute on function public.rag_v2_search(vector, text, text, int) to authenticated, service_role;
commit;
