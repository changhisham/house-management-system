-- =====================================================================
-- HomeBase · 0007 · Supabase Storage: private documents bucket
-- Object path convention: {property_id}/{entity_type|general}/{uuid}-{file_name}
-- Access is checked against the property in the first path segment.
-- Files are only ever served through short-lived signed URLs.
-- =====================================================================

create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;
grant execute on function public.try_uuid(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 26214400,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif',
              'text/plain','text/csv',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'application/msword','application/vnd.ms-excel'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "documents_read" on storage.objects for select to authenticated
  using (bucket_id = 'documents'
         and public.try_uuid((storage.foldername(name))[1]) is not null
         and public.has_permission('documents.view', public.try_uuid((storage.foldername(name))[1])));

create policy "documents_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and public.try_uuid((storage.foldername(name))[1]) is not null
              and public.has_permission('documents.manage', public.try_uuid((storage.foldername(name))[1])));

create policy "documents_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'documents'
         and public.try_uuid((storage.foldername(name))[1]) is not null
         and public.has_permission('documents.manage', public.try_uuid((storage.foldername(name))[1])));
