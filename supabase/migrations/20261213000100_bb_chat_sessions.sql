-- Boses Bantay Phase 1: shared Barangay-Bot chat sessions.
--
-- Lets any approved host computer continue any resident's chat, so a host can
-- shut down mid-conversation without losing the resident's place.
--
-- Privacy: the payload has the same compact schema as the old local SQLite
-- store - menu identifiers and canonical turn summaries only. Raw questions,
-- generated answers, document text, names and addresses are never stored.
-- Rows expire after the session timeout (30 minutes by default) and are
-- deleted by the functions below; deleting a resident's account deletes
-- their sessions (on delete cascade).
--
-- Access: residents never read or write the table directly. The gateway calls
-- the three functions below with the resident's own login token, and each
-- function only touches rows owned by auth.uid().

create table if not exists public.bb_chat_sessions (
  session_id text primary key
    check (session_id ~ '^[a-f0-9]{32}\.[a-f0-9]{64}$'),
  owner_id uuid not null references auth.users(id) on delete cascade,
  version integer not null default 0 check (version >= 0),
  payload jsonb not null check (octet_length(payload::text) <= 65536),
  updated_at timestamptz not null default now()
);

create index if not exists bb_chat_sessions_updated_at_idx on public.bb_chat_sessions (updated_at);
create index if not exists bb_chat_sessions_owner_idx on public.bb_chat_sessions (owner_id);

alter table public.bb_chat_sessions enable row level security;
revoke all on table public.bb_chat_sessions from public, anon, authenticated;
-- No policies on purpose: with RLS on and no grants, direct table access by
-- anon/authenticated is denied. The functions below are the only way in.


-- Load (or create) the caller's session and remove expired sessions.
create or replace function public.bb_chat_session_load(
  p_session_id text,
  p_initial jsonb,
  p_ttl_seconds integer default 1800
)
returns table (version integer, payload jsonb)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 1800), 60), 86400);
begin
  if v_uid is null then
    raise exception 'Sign in to use Barangay-Bot.' using errcode = '42501';
  end if;
  if p_session_id is null or p_session_id !~ '^[a-f0-9]{32}\.[a-f0-9]{64}$' then
    raise exception 'Invalid chat session.' using errcode = '22023';
  end if;

  delete from public.bb_chat_sessions s
   where s.updated_at < now() - make_interval(secs => v_ttl);

  insert into public.bb_chat_sessions (session_id, owner_id, version, payload, updated_at)
  values (p_session_id, v_uid, 0, coalesce(p_initial, '{}'::jsonb), now())
  on conflict (session_id) do nothing;

  return query
    select s.version, s.payload
      from public.bb_chat_sessions s
     where s.session_id = p_session_id
       and s.owner_id = v_uid;

  if not found then
    -- The id exists but belongs to someone else. Do not reveal anything about it.
    raise exception 'Invalid chat session.' using errcode = '42501';
  end if;
end;
$$;


-- Save with optimistic locking. Returns the new version, or null when the
-- session changed in the meantime (the gateway then reports a conflict).
create or replace function public.bb_chat_session_save(
  p_session_id text,
  p_expected_version integer,
  p_generation_id text,
  p_payload jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_version integer;
begin
  if v_uid is null then
    raise exception 'Sign in to use Barangay-Bot.' using errcode = '42501';
  end if;
  if p_payload is null or octet_length(p_payload::text) > 65536 then
    raise exception 'Chat session data is too large.' using errcode = '22023';
  end if;

  update public.bb_chat_sessions s
     set version = s.version + 1,
         payload = p_payload,
         updated_at = now()
   where s.session_id = p_session_id
     and s.owner_id = v_uid
     and s.version = p_expected_version
     and coalesce(s.payload ->> 'generation_id', '') = coalesce(p_generation_id, '')
  returning s.version into v_version;

  return v_version;
end;
$$;


-- Delete one of the caller's sessions (used when a resident starts over).
create or replace function public.bb_chat_session_delete(p_session_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to use Barangay-Bot.' using errcode = '42501';
  end if;
  delete from public.bb_chat_sessions s
   where s.session_id = p_session_id
     and s.owner_id = auth.uid();
end;
$$;

revoke all on function public.bb_chat_session_load(text, jsonb, integer) from public, anon;
revoke all on function public.bb_chat_session_save(text, integer, text, jsonb) from public, anon;
revoke all on function public.bb_chat_session_delete(text) from public, anon;
grant execute on function public.bb_chat_session_load(text, jsonb, integer) to authenticated;
grant execute on function public.bb_chat_session_save(text, integer, text, jsonb) to authenticated;
grant execute on function public.bb_chat_session_delete(text) to authenticated;
