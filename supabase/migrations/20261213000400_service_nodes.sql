-- Boses Bantay Phase 2: host computers ("service nodes"), staff-issued
-- enrollment codes, the shared gateway settings, and the Ngrok token handed
-- only to approved computers.
--
-- How a new computer joins:
--   1. A System Administrator clicks "Add computer" in the Web Admin
--      -> bb_node_create_enrollment_code() returns a one-time code (15 min).
--   2. The Services App on the new computer calls bb_node_enroll(code)
--      -> gets its own node id + secret (stored encrypted on that computer).
--   3. Each time services start, bb_node_bootstrap(id, secret) returns the
--      gateway settings and the Ngrok token (read from Supabase Vault).
--   4. Every ~20 s, bb_node_heartbeat(id, secret, health...) marks it online.
--   5. Revoking a computer (bb_node_revoke) stops 3 and 4 immediately.
--
-- Secrets: enrollment codes and node secrets are stored only as SHA-256
-- hashes. The Ngrok token lives in Supabase Vault under the name
-- 'bb_ngrok_authtoken' (add it in the dashboard: Vault > Add new secret);
-- nothing in this file contains it.

create table if not exists public.bb_service_nodes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  secret_hash text not null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  app_version text check (app_version is null or char_length(app_version) <= 40),
  models jsonb not null default '{}'::jsonb,
  health jsonb not null default '{}'::jsonb,
  machine jsonb not null default '{}'::jsonb,
  request_count bigint not null default 0 check (request_count >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null
);

create table if not exists public.bb_node_enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  node_name text not null check (char_length(node_name) between 1 and 60),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  node_id uuid references public.bb_service_nodes(id) on delete set null
);

create table if not exists public.bb_system_config (
  key text primary key check (key ~ '^[a-z_]{1,40}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.bb_service_nodes enable row level security;
alter table public.bb_node_enrollment_codes enable row level security;
alter table public.bb_system_config enable row level security;
revoke all on table public.bb_service_nodes, public.bb_node_enrollment_codes, public.bb_system_config
  from public, anon, authenticated;

-- System Administrators can list computers (never the secret hash).
grant select (id, name, status, app_version, models, health, machine, request_count,
              created_at, last_seen, revoked_at)
  on public.bb_service_nodes to authenticated;
drop policy if exists bb_service_nodes_admin_read on public.bb_service_nodes;
create policy bb_service_nodes_admin_read on public.bb_service_nodes
  for select to authenticated
  using (public.bb_current_role() = 'System Administrator');


-- ---------------------------------------------------------------- helpers
create or replace function public.bb__sha256(p_value text)
returns text language sql immutable
set search_path = public, extensions, pg_catalog
as $$ select encode(extensions.digest(convert_to(coalesce(p_value, ''), 'UTF8'), 'sha256'), 'hex') $$;

create or replace function public.bb__require_admin()
returns uuid language plpgsql stable security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is null or public.bb_current_role() is distinct from 'System Administrator' then
    raise exception 'Only a System Administrator can manage host computers.' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Verify a computer's id + secret. Returns the node row (active or revoked).
create or replace function public.bb__node_auth(p_node_id uuid, p_secret text)
returns public.bb_service_nodes language plpgsql stable security definer
set search_path = public, pg_catalog
as $$
declare
  v_node public.bb_service_nodes;
begin
  select * into v_node from public.bb_service_nodes
   where id = p_node_id and secret_hash = public.bb__sha256(p_secret);
  if not found or p_secret is null or char_length(p_secret) < 32 then
    raise exception 'This computer is not enrolled.' using errcode = '42501';
  end if;
  return v_node;
end;
$$;

revoke all on function public.bb__sha256(text) from public, anon, authenticated;
revoke all on function public.bb__require_admin() from public, anon, authenticated;
revoke all on function public.bb__node_auth(uuid, text) from public, anon, authenticated;


-- ------------------------------------------------------ admin: enrollment
create or replace function public.bb_node_create_enrollment_code(p_node_name text)
returns table (code text, expires_at timestamptz)
language plpgsql volatile security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_admin uuid := public.bb__require_admin();
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- no 0/O/1/I
  v_bytes bytea := extensions.gen_random_bytes(10);
  v_raw text := '';
  v_name text := btrim(coalesce(p_node_name, ''));
  i int;
begin
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the computer a name (1-60 characters).' using errcode = '22023';
  end if;
  delete from public.bb_node_enrollment_codes c
   where c.used_at is null and c.expires_at < now() - interval '1 day';
  if (select count(*) from public.bb_node_enrollment_codes c
       where c.used_at is null and c.expires_at > now()) >= 5 then
    raise exception 'Too many unused codes. Wait for them to expire (15 minutes).' using errcode = '54000';
  end if;
  for i in 0..9 loop
    v_raw := v_raw || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  code := substr(v_raw, 1, 5) || '-' || substr(v_raw, 6, 5);
  expires_at := now() + interval '15 minutes';
  insert into public.bb_node_enrollment_codes (code_hash, node_name, created_by, expires_at)
  values (public.bb__sha256(v_raw), v_name, v_admin, expires_at);
  return next;
end;
$$;

create or replace function public.bb_node_revoke(p_node_id uuid)
returns void language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
declare v_admin uuid := public.bb__require_admin();
begin
  update public.bb_service_nodes
     set status = 'revoked', revoked_at = now(), revoked_by = v_admin
   where id = p_node_id and status = 'active';
end;
$$;

-- Remove a computer from the list. Only revoked computers can be removed.
create or replace function public.bb_node_remove(p_node_id uuid)
returns void language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
begin
  perform public.bb__require_admin();
  delete from public.bb_service_nodes where id = p_node_id and status = 'revoked';
  if not found then
    raise exception 'Revoke the computer before removing it.' using errcode = '22023';
  end if;
end;
$$;


-- ------------------------------------------------- admin: gateway settings
create or replace function public.bb_set_gateway_config(p_gateway_url text, p_expected_models jsonb default null)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
declare
  v_admin uuid := public.bb__require_admin();
  v_url text := rtrim(btrim(coalesce(p_gateway_url, '')), '/');
  v_value jsonb;
begin
  if v_url !~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)+$' then
    raise exception 'Use the HTTPS address only, for example https://name.ngrok-free.dev' using errcode = '22023';
  end if;
  v_value := jsonb_build_object(
    'gateway_url', v_url,
    'expected_models', coalesce(p_expected_models,
       '{"chat":"qwen3:4b","embedding":"nomic-embed-text"}'::jsonb));
  insert into public.bb_system_config (key, value, updated_at, updated_by)
  values ('gateway', v_value, now(), v_admin)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = v_admin;
  return v_value;
end;
$$;

-- Settings for the Web Admin Computers page. Says whether the Ngrok token is
-- stored, never the token itself.
create or replace function public.bb_admin_gateway_config()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_catalog
as $$
declare
  v_token_set boolean := false;
begin
  perform public.bb__require_admin();
  begin
    execute $q$select exists (select 1 from vault.secrets where name = 'bb_ngrok_authtoken')$q$ into v_token_set;
  exception when others then
    v_token_set := false;
  end;
  return coalesce((select value from public.bb_system_config where key = 'gateway'), '{}'::jsonb)
         || jsonb_build_object('ngrok_token_stored', v_token_set);
end;
$$;

-- Public, non-secret: the one address the app should call (Phase 3).
create or replace function public.bb_gateway_public_config()
returns jsonb language sql stable security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object('gateway_url', (select value ->> 'gateway_url' from public.bb_system_config where key = 'gateway'))
$$;


-- ------------------------------------------------ computer (Services App)
create or replace function public.bb_node_enroll(p_code text, p_node_name text default null, p_machine jsonb default '{}'::jsonb)
returns table (node_id uuid, node_secret text, node_name text)
language plpgsql volatile security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_code public.bb_node_enrollment_codes;
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into v_code from public.bb_node_enrollment_codes c
   where c.code_hash = public.bb__sha256(v_clean)
   for update;
  if not found or v_code.used_at is not null or v_code.expires_at < now() then
    raise exception 'That code is not valid or has expired. Ask an administrator for a new one.' using errcode = '22023';
  end if;
  node_secret := encode(extensions.gen_random_bytes(32), 'hex');
  node_name := coalesce(nullif(btrim(coalesce(p_node_name, '')), ''), v_code.node_name);
  if char_length(node_name) > 60 then node_name := left(node_name, 60); end if;
  insert into public.bb_service_nodes (name, secret_hash, machine, created_by)
  values (node_name, public.bb__sha256(node_secret),
          case when octet_length(coalesce(p_machine, '{}'::jsonb)::text) <= 2048 then coalesce(p_machine, '{}'::jsonb) else '{}'::jsonb end,
          v_code.created_by)
  returning id into node_id;
  update public.bb_node_enrollment_codes set used_at = now(), node_id = bb_node_enroll.node_id where id = v_code.id;
  return next;
end;
$$;

-- Called each time services start: gateway settings + the Ngrok token.
create or replace function public.bb_node_bootstrap(p_node_id uuid, p_secret text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_catalog
as $$
declare
  v_node public.bb_service_nodes := public.bb__node_auth(p_node_id, p_secret);
  v_token text;
begin
  if v_node.status <> 'active' then
    return jsonb_build_object('status', 'revoked');
  end if;
  begin
    execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'bb_ngrok_authtoken' limit 1$q$ into v_token;
  exception when others then
    v_token := null;
  end;
  return jsonb_build_object(
    'status', 'active',
    'node_name', v_node.name,
    'gateway', coalesce((select value from public.bb_system_config where key = 'gateway'), '{}'::jsonb),
    'ngrok_authtoken', v_token,
    'heartbeat_seconds', 20);
end;
$$;

-- Called every ~20 s while the computer is serving.
create or replace function public.bb_node_heartbeat(
  p_node_id uuid, p_secret text, p_health jsonb default '{}'::jsonb,
  p_app_version text default null, p_models jsonb default '{}'::jsonb, p_request_count bigint default null)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
declare
  v_node public.bb_service_nodes := public.bb__node_auth(p_node_id, p_secret);
begin
  if v_node.status <> 'active' then
    return jsonb_build_object('status', 'revoked');
  end if;
  update public.bb_service_nodes set
    last_seen = now(),
    health = case when octet_length(coalesce(p_health, '{}'::jsonb)::text) <= 8192 then coalesce(p_health, '{}'::jsonb) else health end,
    models = case when octet_length(coalesce(p_models, '{}'::jsonb)::text) <= 2048 then coalesce(p_models, '{}'::jsonb) else models end,
    app_version = coalesce(left(p_app_version, 40), app_version),
    request_count = greatest(coalesce(p_request_count, request_count), 0)
  where id = p_node_id;
  return jsonb_build_object('status', 'active', 'heartbeat_seconds', 20);
end;
$$;


-- ------------------------------------------------------------- privileges
revoke all on function public.bb_node_create_enrollment_code(text) from public, anon;
revoke all on function public.bb_node_revoke(uuid) from public, anon;
revoke all on function public.bb_node_remove(uuid) from public, anon;
revoke all on function public.bb_set_gateway_config(text, jsonb) from public, anon;
revoke all on function public.bb_admin_gateway_config() from public, anon;
grant execute on function public.bb_node_create_enrollment_code(text) to authenticated;
grant execute on function public.bb_node_revoke(uuid) to authenticated;
grant execute on function public.bb_node_remove(uuid) to authenticated;
grant execute on function public.bb_set_gateway_config(text, jsonb) to authenticated;
grant execute on function public.bb_admin_gateway_config() to authenticated;

-- Host computers call these with the public anon key plus their own secret.
revoke all on function public.bb_node_enroll(text, text, jsonb) from public;
revoke all on function public.bb_node_bootstrap(uuid, text) from public;
revoke all on function public.bb_node_heartbeat(uuid, text, jsonb, text, jsonb, bigint) from public;
revoke all on function public.bb_gateway_public_config() from public;
grant execute on function public.bb_node_enroll(text, text, jsonb) to anon, authenticated;
grant execute on function public.bb_node_bootstrap(uuid, text) to anon, authenticated;
grant execute on function public.bb_node_heartbeat(uuid, text, jsonb, text, jsonb, bigint) to anon, authenticated;
grant execute on function public.bb_gateway_public_config() to anon, authenticated;
