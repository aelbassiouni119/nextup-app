-- A link to the group's existing Apple Shared Album.
--
-- This is only a link the group stores. Apple offers no way for an app like this to read or
-- sync a Shared Album, so nothing here touches iCloud.

alter table public.groups add column shared_album_url text;

create function public.set_shared_album(p_group uuid, p_url text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_url text := nullif(trim(p_url), '');
begin
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  -- It is shown to everyone as a link, so it must really lead to iCloud over https.
  if v_url is not null
     and (char_length(v_url) > 500
          or v_url !~ '^https://(www\.|share\.)?icloud\.com/[^\s]*$') then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  update public.groups set shared_album_url = v_url where id = p_group;
  perform public.log_audit(p_group, 'album.link_changed', jsonb_build_object('set', v_url is not null));
end;
$$;

revoke execute on function public.set_shared_album(uuid, text) from public, anon;
grant execute on function public.set_shared_album(uuid, text) to authenticated;
