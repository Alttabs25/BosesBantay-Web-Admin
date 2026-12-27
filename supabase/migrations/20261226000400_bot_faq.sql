-- Applied live on 2026-12-26 (approved by paul). Barangay Bot: the FAQ section (asked for by paul, 2026-12-26).
-- An FAQ entry is a row of public.bot_fixes, where the answers staff write already are, so the bot has one source of staff answers.
-- Adds columns and six functions for officers. No existing row, policy or function is changed. Residents still cannot read this table.
-- All three officer roles may write, reorder and check. Only the Captain and the Administrator publish, hide or remove a published answer.
-- A change to a published answer waits as a draft, and residents keep the published one until the draft is approved.
-- Rollback: supabase/rollback/20261226000400_bot_faq_down.sql
begin;
alter table public.bot_fixes drop constraint bot_fixes_problem_check;
alter table public.bot_fixes add constraint bot_fixes_problem_check check (problem in ('fee','outdated','unclear','faq')),   -- faq: written for the FAQ, not to correct an answer
  add column faq boolean not null default false,
  add column faq_order int not null default 0,
  add column faq_hidden boolean not null default false,
  add column faq_draft jsonb,             -- {question, topic, answer, doc} waiting for approval
  add column faq_doc text,                -- the document the answer comes from
  add column checked_at timestamptz;      -- when somebody last compared it with the document
create unique index bot_fixes_one_faq on public.bot_fixes (barangay, lower(question)) where faq;

create function public.bot_faq_may() returns boolean language plpgsql stable security definer set search_path = public, pg_catalog as $$
begin
  if public.kb_is_doc_staff() is not true then raise exception 'Your officer role cannot do this.' using errcode = '42501'; end if;
  return coalesce(public.bb_current_role() in ('System Administrator','Punong Barangay (Barangay Captain)'), false);
end $$;
revoke all on function public.bot_faq_may() from public, anon, authenticated;

-- p_id null: a new entry. p_id of a corrected answer: puts that answer in the FAQ.
create function public.bot_faq_save(p_id uuid, p_barangay text, p_question text, p_topic text, p_answer text, p_doc text default null) returns uuid language plpgsql security definer set search_path = public, pg_catalog as $$
declare may boolean := public.bot_faq_may(); f public.bot_fixes; ask text := trim(regexp_replace(coalesce(p_question, ''), '\s+', ' ', 'g')); body text := trim(coalesce(p_answer, '')); doc text := nullif(trim(p_doc), '');
begin
  if length(ask) not between 5 and 300 then raise exception 'The question must have 5 to 300 characters.' using errcode = '22023'; end if;
  if length(body) not between 3 and 2000 then raise exception 'The answer must have 3 to 2000 characters.' using errcode = '22023'; end if;
  if p_id is null then
    -- The same question may already have an answer from staff. Then that one is used, so there are never two.
    select * into f from public.bot_fixes where barangay = p_barangay and lower(question) = lower(ask) and status <> 'right' and (faq or answer is not null) order by faq desc, changed_at desc limit 1;
    if f.faq then raise exception 'This question is already in the FAQ.' using errcode = '22023'; end if;
  else
    select * into f from public.bot_fixes where id = p_id and status <> 'right' for update;
    if f.id is null then raise exception 'This entry was removed.' using errcode = '22023'; end if;
  end if;
  if f.id is not null and f.problem <> 'faq' then ask := f.question; end if;   -- a correction stays tied to the question it corrects
  if exists (select 1 from public.bot_fixes where barangay = p_barangay and faq and lower(question) = lower(ask) and id is distinct from f.id) then raise exception 'This question is already in the FAQ.' using errcode = '22023'; end if;
  if f.id is null then
    insert into public.bot_fixes (barangay, topic, question, problem, status) values (p_barangay, coalesce(nullif(trim(p_topic), ''), 'Other'), ask, 'faq', 'fixed') returning * into f;
  end if;
  if not f.faq then
    update public.bot_fixes set faq = true, faq_order = (select coalesce(max(faq_order), 0) + 1 from public.bot_fixes where barangay = p_barangay and faq) where id = f.id;
  end if;
  update public.bot_fixes set faq_draft = jsonb_build_object('question', ask, 'topic', coalesce(nullif(trim(p_topic), ''), f.topic), 'answer', body, 'doc', doc), changed_at = now(),
    history = history || public.bot_fix_note(case when may then 'Wrote the FAQ answer' else 'Wrote the FAQ answer, for approval' end) where id = f.id;
  if may then perform public.bot_faq_approve(f.id); end if;
  return f.id;
end $$;

create function public.bot_faq_approve(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if not public.bot_faq_may() then raise exception 'Only the Captain or the Administrator can publish an answer.' using errcode = '42501'; end if;
  update public.bot_fixes set question = faq_draft->>'question', topic = faq_draft->>'topic', answer = faq_draft->>'answer', faq_doc = faq_draft->>'doc', faq_draft = null,
    approved = true, checked_at = now(), changed_at = now(), history = history || public.bot_fix_note('Published it in the FAQ') where id = p_id and faq and faq_draft is not null;
  return found;
end $$;

create function public.bot_faq_hide(p_id uuid, p_hidden boolean) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if not public.bot_faq_may() then raise exception 'Only the Captain or the Administrator can hide or show an answer.' using errcode = '42501'; end if;
  update public.bot_fixes set faq_hidden = p_hidden, changed_at = now(), history = history || public.bot_fix_note(case when p_hidden then 'Hid it from the FAQ' else 'Showed it in the FAQ again' end) where id = p_id and faq and faq_hidden <> p_hidden;
  return found;
end $$;

-- The entries of one topic in their new order. They share the places they already have, so the other topics do not move.
create function public.bot_faq_order(p_ids uuid[]) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.bot_faq_may();
  update public.bot_fixes f set faq_order = place.faq_order
    from (select id, row_number() over (order by at) as n from unnest(p_ids) with ordinality as x(id, at)) want
    join (select faq_order, row_number() over (order by faq_order, id) as n from public.bot_fixes where id = any(p_ids) and faq) place using (n) where f.id = want.id and f.faq;
  return found;
end $$;

-- Compared with the document, and still right.
create function public.bot_faq_checked(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.bot_faq_may();
  update public.bot_fixes set checked_at = now(), history = history || public.bot_fix_note('Checked it, still right') where id = p_id and faq and approved;
  return found;
end $$;

-- Takes an entry out. One that corrects a wrong answer leaves the FAQ only, and the bot keeps the correction.
create function public.bot_faq_remove(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_catalog as $$
declare may boolean := public.bot_faq_may(); f public.bot_fixes;
begin
  select * into f from public.bot_fixes where id = p_id and faq for update;
  if f.id is null then return false; end if;
  if f.approved and not may then raise exception 'Only the Captain or the Administrator can remove a published answer.' using errcode = '42501'; end if;
  if f.problem = 'faq' then delete from public.bot_fixes where id = p_id;
  else update public.bot_fixes set faq = false, faq_hidden = false, faq_draft = null, history = history || public.bot_fix_note('Took it out of the FAQ') where id = p_id; end if;
  return true;
end $$;
revoke all on function public.bot_faq_save(uuid, text, text, text, text, text), public.bot_faq_approve(uuid), public.bot_faq_hide(uuid, boolean), public.bot_faq_order(uuid[]), public.bot_faq_checked(uuid), public.bot_faq_remove(uuid) from public, anon;
grant execute on function public.bot_faq_save(uuid, text, text, text, text, text), public.bot_faq_approve(uuid), public.bot_faq_hide(uuid, boolean), public.bot_faq_order(uuid[]), public.bot_faq_checked(uuid), public.bot_faq_remove(uuid) to authenticated;
commit;
