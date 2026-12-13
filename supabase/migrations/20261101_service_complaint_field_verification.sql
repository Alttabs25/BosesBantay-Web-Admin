-- Field verification for service complaints. Existing intake tables are unchanged.
create table public.bb_service_verifications (
  source_table text not null check (source_table in ('reports','service_complaints')),
  report_id text not null,
  reference_no text not null,
  resident_user_id uuid,
  assigned_to uuid not null references public.users(id),
  assigned_by uuid not null references public.users(id),
  assigned_at timestamptz not null default now(),
  due_at timestamptz,
  status text not null check (status in ('assigned','submitted','reviewed','follow_up','awaiting_resident','referred')),
  result text check (result in ('confirmed','not_found','unable_to_verify')),
  field_notes text,
  observed_at timestamptz,
  observed_location text,
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  review_decision text check (review_decision in ('accept','follow_up','contact_resident','refer')),
  review_note text,
  updated_at timestamptz not null default now(),
  primary key (source_table, report_id)
);
create index bb_service_verifications_assignee on public.bb_service_verifications(assigned_to, status, due_at);

create table public.bb_service_verification_history (
  id uuid primary key default gen_random_uuid(),
  source_table text not null,
  report_id text not null,
  reference_no text not null,
  event_type text not null check (event_type in ('assigned','reassigned','field_result','staff_review')),
  actor_id uuid not null references public.users(id),
  actor_name text not null,
  actor_role text not null,
  assigned_to uuid references public.users(id),
  request_id uuid unique,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index bb_service_verification_history_case on public.bb_service_verification_history(source_table, report_id, created_at desc);

alter table public.bb_service_verifications enable row level security;
alter table public.bb_service_verification_history enable row level security;
revoke all on public.bb_service_verifications, public.bb_service_verification_history from anon, authenticated;
grant select on public.bb_service_verifications, public.bb_service_verification_history to authenticated;

create policy service_verification_case_read on public.bb_service_verifications for select to authenticated using (
  assigned_to = auth.uid() or exists (
    select 1 from public.users u join public.roles r on r.role_id=u.role_id
    where u.id=auth.uid() and r.role_name in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator')
  )
);
create policy service_verification_history_read on public.bb_service_verification_history for select to authenticated using (
  exists (
    select 1 from public.bb_service_verifications c
    where c.source_table=bb_service_verification_history.source_table
      and c.report_id=bb_service_verification_history.report_id
      and (c.assigned_to=auth.uid() or exists (
        select 1 from public.users u join public.roles r on r.role_id=u.role_id
        where u.id=auth.uid() and r.role_name in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator')
      ))
  )
);

create or replace function public.list_service_verification_cases(p_source text default null,p_report_id text default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text;
begin
  select r.role_name into v_role from public.users u join public.roles r on r.role_id=u.role_id where u.id=v_actor;
  if v_role is null or v_role not in ('Tanod / BPSO','Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator') then raise exception 'Not authorized'; end if;
  return query
  select jsonb_build_object(
    'source_table',c.source_table,'report_id',c.report_id,'reference_no',c.reference_no,
    'assigned_to',c.assigned_to,'assigned_name',concat_ws(' ',assignee.first_name,assignee.last_name),
    'assigned_by_name',concat_ws(' ',assigner.first_name,assigner.last_name),
    'reviewed_by_name',concat_ws(' ',reviewer.first_name,reviewer.last_name),
    'assigned_at',c.assigned_at,'due_at',c.due_at,'status',c.status,'result',c.result,
    'field_notes',c.field_notes,'observed_at',c.observed_at,'observed_location',c.observed_location,
    'reviewed_at',c.reviewed_at,'review_decision',c.review_decision,'review_note',c.review_note,
    'category',coalesce(r.category,r.full_details->>'classification',r.full_details->>'category',sc.category,'Service complaint'),
    'description',coalesce(r.summary,to_jsonb(r)->>'description',r.full_details->>'description',r.full_details->>'how',r.full_details->>'raw_narrative',sc.description,''),
    'location',coalesce(to_jsonb(r)->>'location',r.full_details->>'where',r.full_details->>'location',to_jsonb(sc)->>'location_address',sc.location,''),
    'latitude',coalesce(nullif(to_jsonb(r)->>'latitude','')::numeric,sc.latitude),
    'longitude',coalesce(nullif(to_jsonb(r)->>'longitude','')::numeric,sc.longitude),
    'submitted_at',coalesce(r.created_at,sc.created_at)
  )
  from public.bb_service_verifications c
  left join public.users assignee on assignee.id=c.assigned_to
  left join public.users assigner on assigner.id=c.assigned_by
  left join public.users reviewer on reviewer.id=c.reviewed_by
  left join public.reports r on c.source_table='reports' and r.id::text=c.report_id
  left join public.service_complaints sc on c.source_table='service_complaints' and sc.complaint_id::text=c.report_id
  where (p_source is null or c.source_table=p_source) and (p_report_id is null or c.report_id=p_report_id)
    and (v_role in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator') or c.assigned_to=v_actor)
  order by case c.status when 'submitted' then 0 when 'follow_up' then 1 else 2 end, c.due_at nulls last, c.updated_at desc;
end $$;

create or replace function public.assign_service_complaint_verifier(
  p_source text,p_report_id text,p_assigned_to uuid,p_due_at timestamptz,p_note text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_name text; v_role text; v_assignee_role text; v_row jsonb; v_ref text; v_owner uuid; v_old uuid; v_old_status text; v_case public.bb_service_verifications;
begin
  select concat_ws(' ',u.first_name,u.last_name),r.role_name into v_name,v_role from public.users u join public.roles r on r.role_id=u.role_id where u.id=v_actor;
  if v_role is null or v_role not in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator') then raise exception 'Not authorized to assign field verification'; end if;
  if p_request_id is null then raise exception 'Assignment request identifier is required'; end if;
  select r.role_name into v_assignee_role from public.users u join public.roles r on r.role_id=u.role_id where u.id=p_assigned_to and lower(coalesce(u.approval_status,'')) not in ('suspended','deactivated');
  if v_assignee_role is distinct from 'Tanod / BPSO' then raise exception 'Choose an active Tanod / BPSO account'; end if;
  if p_source='reports' then
    select to_jsonb(r) into v_row from public.reports r where r.id::text=p_report_id for update;
    if coalesce(v_row->'full_details'->>'type','service_complaint')<>'service_complaint' then raise exception 'Not a service complaint'; end if;
  elsif p_source='service_complaints' then
    select to_jsonb(c) into v_row from public.service_complaints c where c.complaint_id::text=p_report_id for update;
  else raise exception 'Invalid report source'; end if;
  if v_row is null then raise exception 'Complaint not found'; end if;
  if exists(select 1 from public.bb_service_verification_history where request_id=p_request_id and (source_table<>p_source or report_id<>p_report_id)) then raise exception 'Request identifier already used'; end if;
  if exists(select 1 from public.bb_service_verification_history where request_id=p_request_id) then
    select * into v_case from public.bb_service_verifications where source_table=p_source and report_id=p_report_id;
    return to_jsonb(v_case);
  end if;
  v_ref:=coalesce(v_row->>'reference_no',p_report_id); v_owner:=nullif(v_row->>'user_id','')::uuid;
  select assigned_to,status into v_old,v_old_status from public.bb_service_verifications where source_table=p_source and report_id=p_report_id for update;
  if v_old_status='submitted' then raise exception 'Review the submitted field findings before reassigning this complaint'; end if;
  insert into public.bb_service_verifications(source_table,report_id,reference_no,resident_user_id,assigned_to,assigned_by,assigned_at,due_at,status,result,field_notes,observed_at,observed_location,reviewed_by,reviewed_at,review_decision,review_note,updated_at)
  values(p_source,p_report_id,v_ref,v_owner,p_assigned_to,v_actor,now(),p_due_at,'assigned',null,null,null,null,null,null,null,null,now())
  on conflict(source_table,report_id) do update set reference_no=excluded.reference_no,resident_user_id=excluded.resident_user_id,assigned_to=excluded.assigned_to,assigned_by=excluded.assigned_by,assigned_at=now(),due_at=excluded.due_at,status='assigned',result=null,field_notes=null,observed_at=null,observed_location=null,reviewed_by=null,reviewed_at=null,review_decision=null,review_note=null,updated_at=now()
  returning * into v_case;
  insert into public.bb_service_verification_history(source_table,report_id,reference_no,event_type,actor_id,actor_name,actor_role,assigned_to,request_id,details)
  values(p_source,p_report_id,v_ref,case when v_old is null then 'assigned' else 'reassigned' end,v_actor,v_name,v_role,p_assigned_to,p_request_id,jsonb_build_object('previous_assignee',v_old,'due_at',p_due_at,'note',left(coalesce(p_note,''),1000)));
  if v_owner is not null then
    insert into public.resident_report_notifications(user_id,report_source,report_id,reference_no,event_kind,title,message,report_status,report_kind,sender_name)
    values(v_owner,p_source,p_report_id,v_ref,'service_progress','Naka-assign para sa field check',
      'May itinalagang Tanod / BPSO upang tingnan ang iniulat na concern sa lugar. Magpapadala ang barangay ng update pagkatapos ma-review ang findings.' || E'\nReference: ' || v_ref,
      coalesce(v_row->>'status','Under Review'),'service_complaint',v_name);
  end if;
  return to_jsonb(v_case);
end $$;

create or replace function public.submit_service_complaint_verification(
  p_source text,p_report_id text,p_result text,p_field_notes text,p_observed_at timestamptz,p_observed_location text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text; v_case public.bb_service_verifications; v_name text; v_ref text;
begin
  select r.role_name,concat_ws(' ',u.first_name,u.last_name) into v_role,v_name from public.users u join public.roles r on r.role_id=u.role_id where u.id=v_actor;
  if v_role is distinct from 'Tanod / BPSO' then raise exception 'Only the assigned Tanod / BPSO can submit field findings'; end if;
  if p_result is null or p_result not in ('confirmed','not_found','unable_to_verify') then raise exception 'Choose a verification result'; end if;
  if length(btrim(coalesce(p_field_notes,''))) not between 1 and 4000 then raise exception 'Enter what you observed (up to 4,000 characters)'; end if;
  if length(btrim(coalesce(p_observed_location,''))) not between 1 and 500 then raise exception 'Enter where the field check took place'; end if;
  select * into v_case from public.bb_service_verifications where source_table=p_source and report_id=p_report_id for update;
  if not found or v_case.assigned_to<>v_actor then raise exception 'This complaint is not assigned to your account'; end if;
  if v_case.status not in ('assigned','follow_up') then raise exception 'This assignment is not awaiting a field check'; end if;
  update public.bb_service_verifications set status='submitted',result=p_result,field_notes=btrim(p_field_notes),observed_at=coalesce(p_observed_at,now()),observed_location=btrim(p_observed_location),updated_at=now() where source_table=p_source and report_id=p_report_id returning * into v_case;
  insert into public.bb_service_verification_history(source_table,report_id,reference_no,event_type,actor_id,actor_name,actor_role,assigned_to,request_id,details)
  values(p_source,p_report_id,v_case.reference_no,'field_result',v_actor,v_name,v_role,v_actor,null,jsonb_build_object('result',p_result,'field_notes',btrim(p_field_notes),'observed_at',coalesce(p_observed_at,now()),'observed_location',btrim(p_observed_location)));
  return to_jsonb(v_case);
end $$;

create or replace function public.review_service_complaint_verification(
  p_source text,p_report_id text,p_decision text,p_note text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text; v_name text; v_case public.bb_service_verifications;
begin
  select r.role_name,concat_ws(' ',u.first_name,u.last_name) into v_role,v_name from public.users u join public.roles r on r.role_id=u.role_id where u.id=v_actor;
  if v_role is null or v_role not in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator') then raise exception 'Not authorized to review field findings'; end if;
  if p_decision is null or p_decision not in ('accept','follow_up','contact_resident','refer') then raise exception 'Choose a review decision'; end if;
  if length(btrim(coalesce(p_note,''))) not between 1 and 4000 then raise exception 'Record the review and next step'; end if;
  select * into v_case from public.bb_service_verifications where source_table=p_source and report_id=p_report_id for update;
  if not found or v_case.status<>'submitted' then raise exception 'No field result is waiting for review'; end if;
  update public.bb_service_verifications set status=case p_decision when 'follow_up' then 'follow_up' when 'contact_resident' then 'awaiting_resident' when 'refer' then 'referred' else 'reviewed' end,reviewed_by=v_actor,reviewed_at=now(),review_decision=p_decision,review_note=btrim(p_note),updated_at=now() where source_table=p_source and report_id=p_report_id returning * into v_case;
  insert into public.bb_service_verification_history(source_table,report_id,reference_no,event_type,actor_id,actor_name,actor_role,assigned_to,request_id,details)
  values(p_source,p_report_id,v_case.reference_no,'staff_review',v_actor,v_name,v_role,v_case.assigned_to,null,jsonb_build_object('decision',p_decision,'note',btrim(p_note),'field_result',v_case.result));
  if v_case.resident_user_id is not null then
    insert into public.resident_report_notifications(user_id,report_source,report_id,reference_no,event_kind,title,message,report_status,report_kind,sender_name)
    values(v_case.resident_user_id,p_source,p_report_id,v_case.reference_no,'service_progress','Na-review na ang field check sa inyong reklamo',
      case p_decision when 'accept' then 'Na-review ng barangay ang field check at ipagpapatuloy ang pag-aksyon sa inyong reklamo.' when 'follow_up' then 'Kailangan pa ng follow-up field check para sa inyong reklamo.' when 'contact_resident' then 'Kailangan ng barangay ng karagdagang detalye tungkol sa inyong reklamo.' else 'Ire-refer ng barangay ang inyong concern sa naaangkop na tanggapan.' end || E'\nDetalye: ' || btrim(p_note) || E'\nReference: ' || v_case.reference_no,
      coalesce((select status from public.reports where id::text=p_report_id and p_source='reports'),(select status from public.service_complaints where complaint_id::text=p_report_id and p_source='service_complaints'),'Under Review'),'service_complaint',v_name);
  end if;
  return to_jsonb(v_case);
end $$;

-- Keep the existing complaint lifecycle, but require a confirmed and reviewed
-- field check before the official Resolved transition.
create or replace function public.save_service_complaint_action(p_source text,p_report_id text,p_action text,p_note text,p_request_id uuid,p_expected_last uuid default null)
returns public.bb_service_events language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_name text; v_role text; v_row jsonb; v_last public.bb_service_events; v_event public.bb_service_events; v_stage text; v_status text; v_title text;
begin
 select concat_ws(' ',u.first_name,u.last_name),r.role_name into v_name,v_role from public.users u join public.roles r on r.role_id=u.role_id where u.id=v_actor;
 if v_actor is null or v_role is null or v_role not in ('Barangay Secretary','Barangay Captain','Punong Barangay','System Administrator','Lupon Member','Lupong Tagapamayapa Member') then raise exception 'Not authorized'; end if;
 if p_source='reports' then
   select to_jsonb(r) into v_row from public.reports r where r.id::text=p_report_id for update;
   if coalesce(v_row->'full_details'->>'type','service_complaint')<>'service_complaint' then raise exception 'Not a service complaint'; end if;
 elsif p_source='service_complaints' then
   select to_jsonb(c) into v_row from public.service_complaints c where c.complaint_id::text=p_report_id for update;
 else raise exception 'Invalid report source'; end if;
 if v_row is null then raise exception 'Report not found'; end if;
 select * into v_event from public.bb_service_events where request_id=p_request_id;
 if found then
   if v_event.actor_id<>v_actor or v_event.source_table<>p_source or v_event.report_id<>p_report_id or v_event.action<>p_action or v_event.note<>btrim(p_note) then raise exception 'Request conflict'; end if;
   return v_event;
 end if;
 select * into v_last from public.bb_service_events where source_table=p_source and report_id=p_report_id order by created_at desc,id desc limit 1;
 if v_last.id is distinct from p_expected_last then raise exception 'This complaint was updated. Reload before saving.'; end if;
 if p_note is null or length(btrim(p_note)) not between 1 and 4000 then raise exception 'Enter a note (up to 4000 characters)'; end if;
 v_stage:=coalesce(v_last.stage,case when lower(v_row->>'status') in ('resolved','nareselba','completed') then 'resolved' when lower(v_row->>'status') in ('closed','cancelled','canceled','spam','out of scope') then 'closed_unresolved' when lower(v_row->>'status') in ('investigating','inimbestigahan','in progress','assigned','processing') then 'in_progress' else 'received' end);
 if v_stage in ('resolved','closed_unresolved') and p_action<>'reopen' then raise exception 'Reopen the complaint before recording another action'; end if;
 if p_action='reopen' and v_stage not in ('resolved','closed_unresolved') then raise exception 'Only closed complaints can be reopened'; end if;
 if p_action='start' and v_stage<>'received' then raise exception 'This complaint has already been received'; end if;
 if p_action in ('note','follow_up','resolve') and v_stage='received' then raise exception 'Confirm receipt before recording work or resolution'; end if;
 if p_action='resolve' and not exists (
   select 1 from public.bb_service_verifications v
   where v.source_table=p_source and v.report_id=p_report_id and v.status='reviewed'
     and v.result='confirmed' and v.review_decision='accept'
 ) then raise exception 'Resolve requires a confirmed Tanod field check accepted by staff.'; end if;
 v_stage:=case p_action when 'start' then 'in_progress' when 'reopen' then 'in_progress' when 'note' then v_stage when 'follow_up' then 'follow_up' when 'resolve' then 'resolved' when 'close_unresolved' then 'closed_unresolved' when 'spam' then 'closed_unresolved' when 'out_of_scope' then 'closed_unresolved' else null end;
 if v_stage is null then raise exception 'Invalid action'; end if;
 v_status:=case when p_action='spam' then 'Spam' when p_action='out_of_scope' then 'Out of Scope' else case v_stage when 'resolved' then 'Resolved' when 'closed_unresolved' then 'Closed' else 'Investigating' end end;
 v_title:=case p_action when 'start' then 'Complaint received' when 'note' then 'Service complaint update' when 'follow_up' then 'Follow-up needed' when 'resolve' then 'Complaint resolved' when 'close_unresolved' then 'Closed — not resolved' when 'reopen' then 'Complaint reopened' when 'spam' then 'Complaint marked as spam' when 'out_of_scope' then 'Complaint outside barangay service scope' end;
 insert into public.bb_service_events(source_table,report_id,user_id,reference_no,action,stage,note,actor_id,actor_name,actor_role,request_id)
 values(p_source,p_report_id,(v_row->>'user_id')::uuid,coalesce(v_row->>'reference_no',p_report_id),p_action,v_stage,btrim(p_note),v_actor,v_name,v_role,p_request_id) returning * into v_event;
 if p_source='reports' then update public.reports set status=v_status where id::text=p_report_id;
 else update public.service_complaints set status=v_status where complaint_id::text=p_report_id; end if;
 if v_event.user_id is not null then
   insert into public.resident_report_notifications(user_id,report_source,report_id,reference_no,event_kind,title,message,report_status,report_kind,sender_name)
   values(v_event.user_id,p_source,p_report_id,v_event.reference_no,'service_progress',v_title,v_title || E'\nTala:\n' || btrim(p_note),v_status,'service_complaint',v_name);
 end if;
 return v_event;
end $$;

revoke all on function public.list_service_verification_cases(text,text) from public;
revoke all on function public.assign_service_complaint_verifier(text,text,uuid,timestamptz,text,uuid) from public;
revoke all on function public.submit_service_complaint_verification(text,text,text,text,timestamptz,text) from public;
revoke all on function public.review_service_complaint_verification(text,text,text,text) from public;
grant execute on function public.list_service_verification_cases(text,text) to authenticated;
grant execute on function public.assign_service_complaint_verifier(text,text,uuid,timestamptz,text,uuid) to authenticated;
grant execute on function public.submit_service_complaint_verification(text,text,text,text,timestamptz,text) to authenticated;
grant execute on function public.review_service_complaint_verification(text,text,text,text) to authenticated;
revoke all on function public.save_service_complaint_action(text,text,text,text,uuid,uuid) from public;
grant execute on function public.save_service_complaint_action(text,text,text,text,uuid,uuid) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.bb_service_verifications;
  end if;
end $$;
