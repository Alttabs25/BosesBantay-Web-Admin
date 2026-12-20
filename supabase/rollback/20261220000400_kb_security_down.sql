drop policy if exists kb_originals_staff_write on storage.objects;
drop policy if exists kb_originals_staff_read on storage.objects;
delete from storage.buckets where id = 'kb-originals' and not exists (select 1 from storage.objects where bucket_id = 'kb-originals');
drop function if exists public.kb_is_doc_staff();
