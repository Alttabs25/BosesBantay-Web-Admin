-- APPLIED to the live project 2027-01-01 with paul's approval. Barangay Bot: up to three documents ranked for the opening page of the phone app (asked for by paul, 2027-01-01).
-- One new table and one new function. No existing table, row, policy or function is changed. Ranks are by document name, so a new version keeps its rank.
-- Officers who work with documents can read the ranks. Only the Captain and the Administrator can change them. Residents cannot read the table.
-- Like the other Barangay Bot tables, this does not tie an officer to one barangay: accounts do not record one, and the system serves one.
-- Rollback: supabase/rollback/20270101000100_bot_doc_rank_down.sql
begin;
create table public.bot_doc_rank (
  barangay text not null,
  place smallint not null check (place between 1 and 3),
  source text not null,
  set_by uuid,
  set_at timestamptz not null default now(),
  primary key (barangay, place),
  unique (barangay, source)
);
alter table public.bot_doc_rank enable row level security;
revoke all on public.bot_doc_rank from public, anon, authenticated;
grant select on public.bot_doc_rank to authenticated, service_role;
create policy bot_doc_rank_read on public.bot_doc_rank for select to authenticated using (public.kb_is_doc_staff());

-- Saves the whole ranking in one step, first place first. An empty list removes every rank.
create function public.bot_doc_rank_set(p_barangay text, p_sources text[]) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true or coalesce(public.bb_current_role() in ('System Administrator','Punong Barangay (Barangay Captain)'), false) is not true then
    raise exception 'Only the Captain or the Administrator can rank documents.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_sources), 0) > 3 or (select count(*) <> count(distinct s) from unnest(p_sources) s) then
    raise exception 'Choose up to three different documents.' using errcode = '22023';
  end if;
  -- Only names of documents this barangay really has.
  if exists (select 1 from unnest(p_sources) s where not exists (select 1 from public.rag_v2_chunks c where c.barangay = p_barangay and c.source = s and c.approval <> 'hidden')) then
    raise exception 'That document is not in the library. Please refresh this page.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('bot_doc_rank/' || p_barangay));
  delete from public.bot_doc_rank where barangay = p_barangay;
  insert into public.bot_doc_rank (barangay, place, source, set_by) select p_barangay, n, s, auth.uid() from unnest(p_sources) with ordinality as t(s, n);
  return true;
end $$;
revoke all on function public.bot_doc_rank_set(text, text[]) from public, anon;
grant execute on function public.bot_doc_rank_set(text, text[]) to authenticated;
commit;
