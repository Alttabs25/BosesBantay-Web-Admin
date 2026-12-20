-- Boses Bantay knowledge base v2, part 3 of 4: search, card match, publish, rollback.
-- All SECURITY INVOKER except publish/rollback (staff-gated). Rollback: ..._down.sql
set local search_path = public, extensions, pg_catalog;

create or replace function public.kb_search(
  query_embedding vector(768), query_text text, match_sections int default 4
) returns table (
  section_id uuid, document_title text, heading text, context_header text, content text,
  is_sample boolean, page_start int, score real, best_similarity real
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
         (p.sc * s.search_weight)::real, coalesce(p.best, 0)::real
    from per_section p
    join public.kb_sections s on s.id = p.section_id
    join public.kb_document_versions v on v.id = s.version_id
    join public.kb_documents d on d.id = v.document_id
   order by p.sc * s.search_weight desc
   limit greatest(1, least(match_sections, 8));
$$;

create or replace function public.kb_match_card(query_embedding vector(768), query_text text)
returns table (card_id uuid, service_name text, fee_amount numeric, fee_note text, office_hours text,
               processing_time text, requirements jsonb, steps jsonb, office text, section_id uuid, similarity real)
language sql stable set search_path = public, extensions, pg_catalog as $$
  select c.id, c.service_name, c.fee_amount, c.fee_note, c.office_hours, c.processing_time,
         c.requirements, c.steps, c.office, c.section_id, (1 - (c.embedding <=> query_embedding))::real
    from public.kb_cards c
    join public.kb_document_versions v on v.id = c.version_id and v.status = 'published'
   where c.status = 'approved' and c.embedding is not null
     and (1 - (c.embedding <=> query_embedding)) >= 0.78
     and (c.service_name % query_text or exists (select 1 from unnest(c.aliases) a where query_text ilike '%' || a || '%'))
   order by c.embedding <=> query_embedding
   limit 1;
$$;

-- Changes on every publish or rollback so the answer cache can clear itself.
create or replace function public.kb_index_version() returns text
language sql stable set search_path = public as $$
  select coalesce(max(published_at)::text, '0') || ':' || count(*) filter (where status = 'published')::text
    from public.kb_document_versions;
$$;

create or replace function public.kb_publish_version(p_version_id uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_catalog as $$
declare v public.kb_document_versions; role_name text;
begin
  if auth.role() <> 'service_role' then
    role_name := public.bb_current_role();
    if role_name is null or role_name not in ('System Administrator','Punong Barangay (Barangay Captain)','Barangay Secretary') then
      raise exception 'Not allowed to publish documents' using errcode = '42501';
    end if;
  end if;
  select * into v from public.kb_document_versions where id = p_version_id for update;
  if not found or v.status not in ('ready','superseded') then
    raise exception 'Version is not ready to publish' using errcode = '22023';
  end if;
  update public.kb_search_units set is_live = false
   where version_id in (select id from public.kb_document_versions where document_id = v.document_id and id <> p_version_id);
  update public.kb_document_versions set status = 'superseded'
   where document_id = v.document_id and id <> p_version_id and status = 'published';
  update public.kb_search_units set is_live = true where version_id = p_version_id;
  update public.kb_document_versions set status = 'published', published_at = now(), published_by = auth.uid() where id = p_version_id;
  update public.kb_documents set current_version_id = p_version_id, status = 'published', updated_at = now() where id = v.document_id;
end $$;

create or replace function public.kb_rollback(p_document_id uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_catalog as $$
declare prev uuid; role_name text;
begin
  if auth.role() <> 'service_role' then
    role_name := public.bb_current_role();
    if role_name is null or role_name not in ('System Administrator','Punong Barangay (Barangay Captain)','Barangay Secretary') then
      raise exception 'Not allowed to roll back documents' using errcode = '42501';
    end if;
  end if;
  select id into prev from public.kb_document_versions
   where document_id = p_document_id and status = 'superseded' order by version_no desc limit 1;
  if prev is null then raise exception 'No earlier version to restore' using errcode = '22023'; end if;
  update public.kb_search_units set is_live = false
   where version_id in (select id from public.kb_document_versions where document_id = p_document_id and status = 'published');
  update public.kb_document_versions set status = 'superseded' where document_id = p_document_id and status = 'published';
  update public.kb_search_units set is_live = true where version_id = prev;
  update public.kb_document_versions set status = 'published', published_at = now(), published_by = auth.uid() where id = prev;
  update public.kb_documents set current_version_id = prev, updated_at = now() where id = p_document_id;
end $$;

revoke all on function public.kb_publish_version(uuid), public.kb_rollback(uuid) from public, anon;
grant execute on function public.kb_publish_version(uuid), public.kb_rollback(uuid) to authenticated, service_role;
revoke all on function public.kb_search(vector, text, int), public.kb_match_card(vector, text), public.kb_index_version() from public, anon;
grant execute on function public.kb_search(vector, text, int), public.kb_match_card(vector, text), public.kb_index_version() to authenticated, service_role;
