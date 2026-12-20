-- Boses Bantay knowledge base v2, part 6: read-only helpers that return example questions from LIVE (published) content only.
-- They change no data. Rollback: supabase/rollback/20261220000600_kb_suggest_down.sql

-- 1) Closest example questions to what the resident typed (one per section).
create or replace function public.kb_suggest(query_embedding vector(768), want_language text default null, max_items int default 3)
returns table (section_id uuid, question text, similarity real)
language sql stable set search_path = public, extensions, pg_catalog as $$
  select distinct on (c.section_id) c.section_id, c.content, c.sim::real
    from (
      select u.section_id, u.content, 1 - (u.embedding <=> query_embedding) as sim,
             (u.language is not distinct from want_language) as same_language
        from public.kb_search_units u
       where u.is_live and u.kind = 'question'
       order by u.embedding <=> query_embedding
       limit 40
    ) c
   order by c.section_id, c.same_language desc, c.sim desc
$$;

-- 2) Questions from OTHER sections of the same documents as the sections just used (follow-up ideas).
create or replace function public.kb_related(from_sections uuid[], want_language text default null, max_items int default 3)
returns table (section_id uuid, question text)
language sql stable set search_path = public, extensions, pg_catalog as $$
  select distinct on (u.section_id) u.section_id, u.content
    from public.kb_search_units u
    join public.kb_sections s on s.id = u.section_id
   where u.is_live and u.kind = 'question'
     and s.version_id in (select s2.version_id from public.kb_sections s2 where s2.id = any(from_sections))
     and u.section_id <> all (from_sections)
   order by u.section_id, (u.language is not distinct from want_language) desc, md5(u.id::text)
   limit greatest(1, least(max_items, 6))
$$;

-- 3) Starter questions for a new chat: one per live section, spread over documents, rotated daily.
create or replace function public.kb_starters(want_language text default null, max_items int default 4)
returns table (section_id uuid, question text)
language sql stable set search_path = public, extensions, pg_catalog as $$
  select q.section_id, q.content
    from (
      select distinct on (u.section_id) u.section_id, u.content, s.version_id
        from public.kb_search_units u
        join public.kb_sections s on s.id = u.section_id
       where u.is_live and u.kind = 'question'
       order by u.section_id, (u.language is not distinct from want_language) desc, md5(u.id::text || current_date::text)
    ) q
   order by md5(q.section_id::text || current_date::text)
   limit greatest(1, least(max_items, 8))
$$;

revoke all on function public.kb_suggest(vector, text, int), public.kb_related(uuid[], text, int), public.kb_starters(text, int) from public, anon;
grant execute on function public.kb_suggest(vector, text, int), public.kb_related(uuid[], text, int), public.kb_starters(text, int) to authenticated, service_role;
