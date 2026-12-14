-- Lets a System Administrator rename a host computer from the Web Admin.
-- An open Services App picks up the new name at its next check-in (about 20 s).
create or replace function public.bb_node_rename(p_node_id uuid, p_name text)
returns text language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  perform public.bb__require_admin();
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the computer a name (1-60 characters).' using errcode = '22023';
  end if;
  update public.bb_service_nodes set name = v_name where id = p_node_id;
  if not found then
    raise exception 'That computer is no longer in the list.' using errcode = 'P0002';
  end if;
  return v_name;
end;
$$;

revoke all on function public.bb_node_rename(uuid, text) from public, anon;
grant execute on function public.bb_node_rename(uuid, text) to authenticated;

-- Each check-in also returns the current name, so a rename reaches the Services App.
-- Same function as 20261213000400 apart from the returned node_name; grants are kept.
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
  return jsonb_build_object('status', 'active', 'node_name', v_node.name, 'heartbeat_seconds', 20);
end;
$$;
