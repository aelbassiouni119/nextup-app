-- Invitations: the only way into a group.
--
-- A token is 32 random bytes shown to the inviter once. Only its sha256 is stored, so a
-- database leak does not hand out working invitations.

create function public.hash_invitation_token(p_token text)
returns text
language sql immutable
set search_path = public, extensions
as $$
  select encode(digest(p_token, 'sha256'), 'hex');
$$;

create function public.create_invitation(
  p_group         uuid,
  p_email         text default null,
  p_expires_hours int default 168,
  p_max_uses      int default 1
)
returns table (id uuid, token text)
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_token text;
  v_id    uuid;
begin
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  if p_expires_hours is null or p_expires_hours not between 1 and 720
     or p_max_uses is null or p_max_uses not between 1 and 50 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  if not public.check_rate_limit('invite:' || auth.uid(), 30, 3600) then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;

  -- base64url without padding
  v_token := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');

  insert into public.group_invitations (group_id, token_hash, email, max_uses, expires_at, created_by)
  values (
    p_group,
    public.hash_invitation_token(v_token),
    nullif(lower(trim(p_email)), ''),
    p_max_uses,
    now() + make_interval(hours => p_expires_hours),
    auth.uid()
  )
  returning group_invitations.id into v_id;

  perform public.log_audit(p_group, 'invitation.created', jsonb_build_object('invitation_id', v_id));

  return query select v_id, v_token;
end;
$$;

create function public.revoke_invitation(p_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group uuid;
begin
  select group_id into v_group from public.group_invitations where id = p_id;

  -- Same answer for "not yours" and "does not exist", so ids cannot be probed.
  if v_group is null or not public.has_role(v_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  update public.group_invitations
     set revoked_at = now()
   where id = p_id and revoked_at is null;

  perform public.log_audit(v_group, 'invitation.revoked', jsonb_build_object('invitation_id', p_id));
end;
$$;

-- What a visitor holding a link may learn before signing in: the group's name, the email
-- the invitation is reserved for, and whether it still works. Unknown tokens return no row.
create function public.peek_invitation(p_token text)
returns table (group_name text, email text, valid boolean, reason text)
language sql stable security definer
set search_path = public, extensions
as $$
  select
    g.name,
    i.email::text,
    i.revoked_at is null and i.expires_at > now() and i.uses < i.max_uses,
    case
      when i.revoked_at is not null then 'invite_revoked'
      when i.expires_at <= now()    then 'invite_expired'
      when i.uses >= i.max_uses     then 'invite_used'
    end
  from public.group_invitations i
  join public.groups g on g.id = i.group_id
  where i.token_hash = public.hash_invitation_token(p_token);
$$;

create function public.accept_invitation(p_token text)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user  uuid := auth.uid();
  v_email citext;
  v_inv   public.group_invitations%rowtype;
begin
  if v_user is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;

  -- The row lock makes two people racing for the last use queue up behind each other.
  select * into v_inv
    from public.group_invitations
   where token_hash = public.hash_invitation_token(p_token)
     for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;

  -- Someone already in the group just gets sent there; nothing is consumed.
  if exists (select 1 from public.group_members where group_id = v_inv.group_id and user_id = v_user) then
    return v_inv.group_id;
  end if;

  if v_inv.revoked_at is not null then
    raise exception using errcode = 'P0001', message = 'invite_revoked';
  end if;
  if v_inv.expires_at <= now() then
    raise exception using errcode = 'P0001', message = 'invite_expired';
  end if;

  select email into v_email from public.profiles where id = v_user;
  if v_inv.email is not null and v_inv.email <> v_email then
    raise exception using errcode = 'P0001', message = 'invite_wrong_email';
  end if;

  if v_inv.uses >= v_inv.max_uses then
    raise exception using errcode = 'P0001', message = 'invite_used';
  end if;

  -- "on conflict" covers the same person accepting two links to one group at the same moment.
  insert into public.group_members (group_id, user_id, role)
  values (v_inv.group_id, v_user, 'member')
  on conflict (group_id, user_id) do nothing;
  if not found then
    return v_inv.group_id;
  end if;

  update public.group_invitations set uses = uses + 1 where id = v_inv.id;

  perform public.log_audit(v_inv.group_id, 'member.joined', jsonb_build_object('user_id', v_user));

  return v_inv.group_id;
end;
$$;

revoke execute on function public.hash_invitation_token(text) from public, anon, authenticated;
revoke execute on function public.create_invitation(uuid, text, int, int) from public, anon;
revoke execute on function public.revoke_invitation(uuid) from public, anon;
revoke execute on function public.accept_invitation(text) from public, anon;

grant execute on function public.create_invitation(uuid, text, int, int) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.peek_invitation(text) to anon, authenticated, service_role;
