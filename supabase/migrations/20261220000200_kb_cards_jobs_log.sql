-- Boses Bantay knowledge base v2, part 2 of 4: knowledge cards, ingest jobs, query log.
-- Rollback: supabase/rollback/20261220000200_kb_cards_jobs_log_down.sql
set local search_path = public, extensions, pg_catalog;

create table if not exists public.kb_cards (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.kb_documents(id) on delete cascade,
  version_id uuid not null references public.kb_document_versions(id) on delete cascade,
  section_id uuid references public.kb_sections(id) on delete set null,
  service_name text not null,
  aliases text[] not null default '{}',
  fee_amount numeric,
  fee_currency text default 'PHP',
  fee_note text,
  office_hours text,
  processing_time text,
  requirements jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  office text,
  status text not null default 'draft' check (status in ('draft','approved','retired')),
  approved_by uuid,
  approved_at timestamptz,
  embedding vector(768),
  created_at timestamptz not null default now()
);
create index if not exists kb_cards_name_idx on public.kb_cards using gin (service_name gin_trgm_ops);
create index if not exists kb_cards_version_idx on public.kb_cards (version_id);

create table if not exists public.kb_ingest_jobs (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.kb_document_versions(id) on delete cascade,
  stage text not null,
  status text not null default 'running' check (status in ('queued','running','done','failed')),
  progress int not null default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists kb_jobs_version_idx on public.kb_ingest_jobs (version_id);

create table if not exists public.kb_query_log (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  language text,
  outcome text not null check (outcome in ('answered','not_documented','out_of_scope','error')),
  section_ids uuid[] not null default '{}',
  card_id uuid,
  cache_hit boolean not null default false,
  latency_ms int,
  question_text text  -- kept only for not_documented, removed after 30 days
);
create index if not exists kb_query_log_created_idx on public.kb_query_log (created_at);

create or replace function public.kb_purge_query_log()
returns void language sql security definer set search_path = public as $$
  update public.kb_query_log set question_text = null
   where question_text is not null and created_at < now() - interval '30 days';
  delete from public.kb_query_log where created_at < now() - interval '180 days';
$$;
revoke all on function public.kb_purge_query_log() from public, anon, authenticated;
