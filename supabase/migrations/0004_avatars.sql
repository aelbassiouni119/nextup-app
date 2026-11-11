-- Profile pictures live in a private bucket at <user_id>/avatar.webp.
-- Clients can only read them, through short-lived signed URLs, and only for people they
-- share a group with. Uploads go through the server, which re-encodes the image first.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy "avatars: readable by people who share a group"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.shares_group(((storage.foldername(name))[1])::uuid)
  );

-- No insert, update or delete policies: only the service role writes to this bucket.
