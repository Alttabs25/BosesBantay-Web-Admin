-- Removes the FAQ. Corrections stay. Entries written only for the FAQ are deleted, so save a copy of them first.
begin;
drop function public.bot_faq_save(uuid, text, text, text, text, text), public.bot_faq_approve(uuid), public.bot_faq_hide(uuid, boolean), public.bot_faq_order(uuid[]), public.bot_faq_checked(uuid), public.bot_faq_remove(uuid), public.bot_faq_may();
delete from public.bot_fixes where problem = 'faq';
drop index public.bot_fixes_one_faq;
alter table public.bot_fixes drop column faq, drop column faq_order, drop column faq_hidden, drop column faq_draft, drop column faq_doc, drop column checked_at, drop constraint bot_fixes_problem_check;
alter table public.bot_fixes add constraint bot_fixes_problem_check check (problem in ('fee','outdated','unclear'));
commit;
