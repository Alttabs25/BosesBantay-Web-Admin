-- Let System Administrators see the computer ID (row access is still limited by policy).
grant select (node_number) on public.bb_service_nodes to authenticated;
