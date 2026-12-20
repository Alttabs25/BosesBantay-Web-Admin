-- Boses Bantay knowledge base v2, part 1 of 4: core tables.
-- Adds new kb_* tables only. public.rag_documents and match_rag_documents are NOT touched.
-- Rollback: supabase/rollback/20261220000100_kb_core_down.sql
-- Review note: apply parts 1-4 in order, in the Supabase SQL editor as owner.

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;
set local search_path = public, extensions, pg_catalog;

create table if not exists public.kb_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  doc_type text,
  barangay text,
  reference_number text,
  language text,
  is_sample boolean not null default false,
  status text not null default 'draft' check (status in ('draft','in_review','published','archived')),
  current_version_id uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.kb_document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.kb_documents(id) on delete cascade,
  version_no int not null,
  storage_path text,
  file_sha256 text,
  mime_type text,
  page_count int,
  pipeline_version text,
  embedding_model text,
  health_score numeric,
  parse_report jsonb not null default '{}'::jsonb,
  status text not null default 'processing' check (status in ('processing','ready','published','superseded','failed')),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid,
  unique (document_id, version_no)
);
alter table public.kb_documents
  add constraint kb_documents_current_version_fk
  foreign key (current_version_id) references public.kb_document_versions(id) on delete set null;

create table if not exists public.kb_sections (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.kb_document_versions(id) on delete cascade,
  ord int not null,
  heading text,
  heading_path text[] not null default '{}',
  content text not null,
  context_header text,
  summary text,
  page_start int,
  page_end int,
  is_boilerplate boolean not null default false,
  search_weight real not null default 1.0,
  content_hash text,
  unique (version_id, ord)
);
create index if not exists kb_sections_version_idx on public.kb_sections (version_id);

create table if not exists public.kb_search_units (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.kb_sections(id) on delete cascade,
  version_id uuid not null references public.kb_document_versions(id) on delete cascade,
  kind text not null check (kind in ('piece','question','summary','card')),
  language text check (language in ('en','tl','taglish')),
  content text not null,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('simple', content)) stored,
  search_weight real not null default 1.0,
  is_live boolean not null default false
);
create index if not exists kb_units_section_idx on public.kb_search_units (section_id);
create index if not exists kb_units_version_idx on public.kb_search_units (version_id);
create index if not exists kb_units_embedding_idx on public.kb_search_units
  using hnsw (embedding vector_cosine_ops) where is_live;
create index if not exists kb_units_fts_idx on public.kb_search_units using gin (fts);
create index if not exists kb_units_trgm_idx on public.kb_search_units using gin (content gin_trgm_ops);
