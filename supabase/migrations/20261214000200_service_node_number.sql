-- A permanent ID for each host computer, issued by the database (shown as 0000-0001).
-- Nobody can choose or change it, and a removed computer's number is never reused.
begin;

alter table public.bb_service_nodes add column if not exists node_number bigint;

do $$
declare
  v_attidentity "char";
  v_atthasdef boolean;
begin
  select a.attidentity, a.atthasdef
    into v_attidentity, v_atthasdef
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = 'bb_service_nodes'
     and a.attname = 'node_number';

  if v_attidentity = '' then
    execute $q$
      update public.bb_service_nodes n set node_number = o.position
        from (
          select id,
                 coalesce((select max(node_number) from public.bb_service_nodes), 0)
                 + row_number() over (order by created_at, id) as position
            from public.bb_service_nodes
           where node_number is null
        ) o
       where o.id = n.id
         and n.node_number is null
    $q$;

    alter table public.bb_service_nodes alter column node_number set not null;

    if not v_atthasdef then
      alter table public.bb_service_nodes alter column node_number add generated always as identity;
    end if;
  end if;
end;
$$;

select setval(pg_get_serial_sequence('public.bb_service_nodes', 'node_number'),
              coalesce((select max(node_number) from public.bb_service_nodes), 0) + 1, false);

do $$
begin
  if not exists (
    select 1
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = 'bb_service_nodes'
       and c.conname = 'bb_service_nodes_node_number_key'
  ) then
    alter table public.bb_service_nodes add constraint bb_service_nodes_node_number_key unique (node_number);
  end if;
end;
$$;

create or replace function public.bb__keep_node_number()
returns trigger language plpgsql set search_path = public, pg_catalog
as $$
begin
  if new.node_number is distinct from old.node_number then
    raise exception 'A computer ID cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists bb_service_nodes_keep_number on public.bb_service_nodes;
create trigger bb_service_nodes_keep_number before update on public.bb_service_nodes
  for each row execute function public.bb__keep_node_number();

-- The check-in functions now return the ID. Their grants are kept.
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
    'node_number', v_node.node_number,
    'gateway', coalesce((select value from public.bb_system_config where key = 'gateway'), '{}'::jsonb),
    'ngrok_authtoken', v_token,
    'heartbeat_seconds', 20);
end;
$$;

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
  return jsonb_build_object('status', 'active', 'node_name', v_node.name, 'node_number', v_node.node_number, 'heartbeat_seconds', 20);
end;
$$;

commit;
