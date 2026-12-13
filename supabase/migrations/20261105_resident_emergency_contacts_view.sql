-- Read-only resident directory. Existing emergency_contacts data and policies stay intact.
-- Only published contacts (active or legacy NULL active flag) are exposed to app clients.
create or replace view public.resident_emergency_contacts
with (security_barrier = true) as
select
  contact_id,
  agency_name,
  contact_person,
  phone_number,
  category,
  is_active
from public.emergency_contacts
where coalesce(is_active, true);

grant select on public.resident_emergency_contacts to anon, authenticated;

notify pgrst, 'reload schema';
