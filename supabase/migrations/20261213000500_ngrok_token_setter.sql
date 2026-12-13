-- Boses Bantay Phase 2: let the barangay's own setup script store the Ngrok
-- token in Supabase Vault without anyone typing or seeing it.
--
-- Only the service_role key can call this (it lives in the administrator's
-- local shared .env and is never shipped in an app). The token is written to
-- Vault as 'bb_ngrok_authtoken' (created or replaced) and never returned.

create or replace function public.bb_service_set_ngrok_token(p_token text)
returns text
language plpgsql volatile security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_token text := btrim(coalesce(p_token, ''));
begin
  if v_token !~ '^[A-Za-z0-9_]{20,200}$' then
    raise exception 'That does not look like an Ngrok authtoken.' using errcode = '22023';
  end if;
  select id into v_id from vault.secrets where name = 'bb_ngrok_authtoken' limit 1;
  if v_id is null then
    perform vault.create_secret(v_token, 'bb_ngrok_authtoken',
      'Barangay Ngrok token for approved Boses Bantay host computers');
    return 'stored';
  end if;
  perform vault.update_secret(v_id, v_token);
  return 'replaced';
end;
$$;

revoke all on function public.bb_service_set_ngrok_token(text) from public, anon, authenticated;
grant execute on function public.bb_service_set_ngrok_token(text) to service_role;
