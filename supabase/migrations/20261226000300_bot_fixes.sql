-- APPLIED to the live database on 2026-12-26 (approved by paul). Barangay Bot: what happens after an answer is marked wrong (asked for by paul, 2026-12-26).
-- Adds ONE new table and five functions for officers, and lets public.bot_questions record that an answer was held back.
-- While a fix is open, the bot sends residents who ask the same thing to the Barangay Hall. Residents cannot read this table.
-- Who may do what follows the Barangay Bot page: all three roles may report, write and close. Only the Captain and the Administrator approve a written answer.
-- Rollback: supabase/rollback/20261226000300_bot_fixes_down.sql
begin;
alter table public.bot_questions drop constraint bot_questions_outcome_check, drop constraint bot_questions_got_check;
alter table public.bot_questions add constraint bot_questions_outcome_check check (outcome in ('answered','not_in_documents','failed','smalltalk','urgent','held')),
  add constraint bot_questions_got_check check (got in ('answered','not_in_documents','failed','smalltalk','held'));

create table public.bot_fixes (
  id uuid primary key default gen_random_uuid(),
  barangay text not null,
  topic text not null,
  question text not null check (length(question) <= 300),
  bad_answer text check (length(bad_answer) <= 8000),
  amounts jsonb,
  problem text not null check (problem in ('fee','outdated','unclear')),
  status text not null default 'open' check (status in ('open','fixed','right')),   -- right: the answer was correct after all
  answer text check (length(answer) between 3 and 2000),                            -- the right answer, written by staff
  approved boolean not null default false,
  history jsonb not null default '[]',                                              -- who did what, and when
  opened_at timestamptz not null default now(),
  changed_at timestamptz not null default now()
);
create unique index bot_fixes_one_open on public.bot_fixes (barangay, lower(question)) where status = 'open';
alter table public.bot_fixes enable row level security;
revoke all on public.bot_fixes from public, anon, authenticated;
grant select on public.bot_fixes to authenticated;
grant select, update on public.bot_fixes to service_role;
create policy bot_fixes_staff_read on public.bot_fixes for select to authenticated using ((select public.kb_is_doc_staff()));

-- One line of history, with the officer's name.
create function public.bot_fix_note(p_did text) returns jsonb language sql stable security definer set search_path = public, pg_catalog as $$
  select jsonb_build_array(jsonb_build_object('at', now(), 'did', p_did, 'who', coalesce((select nullif(trim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id = auth.uid()), 'Staff')));
$$;
revoke all on function public.bot_fix_note(text) from public, anon, authenticated;

create function public.bot_fix_open(p_ids text[], p_problem text) returns uuid language plpgsql security definer set search_path = public, pg_catalog as $$
declare q public.bot_questions; found_id uuid;
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  select * into q from public.bot_questions where id = any(p_ids) and question is not null and flag is null order by asked_at desc limit 1;
  if q.id is null then raise exception 'The question text was not kept, so the bot cannot hold this answer.' using errcode = '22023'; end if;
  insert into public.bot_fixes (barangay, topic, question, bad_answer, amounts, problem, history)
    values (q.barangay, q.topic, q.question, q.answer, q.fees, p_problem, public.bot_fix_note('Reported'))
    on conflict (barangay, lower(question)) where status = 'open'
    do update set problem = excluded.problem, bad_answer = excluded.bad_answer, amounts = excluded.amounts, history = bot_fixes.history || public.bot_fix_note('Reported again'), changed_at = now()
    returning id into found_id;
  update public.bot_questions set feedback = 'down' where id = any(p_ids) and barangay = q.barangay;
  return found_id;
end $$;

-- p_text null: stop using the written answer.
create function public.bot_fix_answer(p_id uuid, p_text text) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
declare may boolean := public.bb_current_role() in ('System Administrator','Punong Barangay (Barangay Captain)'); body text := nullif(trim(p_text), '');
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if body is null and may is not true and exists (select 1 from public.bot_fixes where id = p_id and approved) then
    raise exception 'Only the Captain or the Administrator can stop an approved answer.' using errcode = '42501'; end if;
  update public.bot_fixes set answer = body, approved = body is not null and may is true, changed_at = now(),
    history = history || public.bot_fix_note(case when body is null then 'Removed the written answer' when may is true then 'Wrote and approved the right answer' else 'Wrote the right answer' end)
    where id = p_id and status <> 'right';
  return found;
end $$;

create function public.bot_fix_approve(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if (public.bb_current_role() in ('System Administrator','Punong Barangay (Barangay Captain)')) is not true then
    raise exception 'Only the Captain or the Administrator can approve an answer.' using errcode = '42501'; end if;
  update public.bot_fixes set approved = true, changed_at = now(), history = history || public.bot_fix_note('Approved the written answer') where id = p_id and answer is not null and not approved and status <> 'right';
  return found;
end $$;

create function public.bot_fix_close(p_id uuid, p_right boolean default false) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
declare f public.bot_fixes;
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  if exists (select 1 from public.bot_fixes where id = p_id and status = 'open' and answer is not null and not approved and not p_right) then
    raise exception 'The written answer is still waiting for approval.' using errcode = '22023'; end if;
  update public.bot_fixes set status = case when p_right then 'right' else 'fixed' end, changed_at = now(),
    history = history || public.bot_fix_note(case when p_right then 'Marked it correct after all' else 'Closed it as fixed' end)
    where id = p_id and status = 'open' returning * into f;
  if f.id is null then return false; end if;
  update public.bot_questions set feedback = 'up' where barangay = f.barangay and lower(question) = lower(f.question) and feedback = 'down';
  return true;
end $$;

create function public.bot_fix_reopen(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  update public.bot_fixes set status = 'open', changed_at = now(), history = history || public.bot_fix_note('Opened it again') where id = p_id and status <> 'open';
  return found;
end $$;
revoke all on function public.bot_fix_open(text[], text), public.bot_fix_answer(uuid, text), public.bot_fix_approve(uuid), public.bot_fix_close(uuid, boolean), public.bot_fix_reopen(uuid) from public, anon;
grant execute on function public.bot_fix_open(text[], text), public.bot_fix_answer(uuid, text), public.bot_fix_approve(uuid), public.bot_fix_close(uuid, boolean), public.bot_fix_reopen(uuid) to authenticated;
commit;
