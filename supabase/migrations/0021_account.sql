-- Deleting an account: the person first leaves every group, exactly as if they had tapped
-- "Leave group" in each (their week reopens, their open requests close, votes are recounted).
-- Server only; the app calls it right before removing the sign-in itself.

-- Returns the groups that were deleted because the person was their only member, so that
-- the app can remove those groups' photo files as well.
create function public.remove_from_all_groups(p_user uuid)
returns uuid[]
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group   uuid;
  v_role    text;
  v_members int;
  v_deleted uuid[] := '{}';
begin
  -- First lock every group (in id order, like the scheduled job, so the two cannot block each
  -- other) and check under the lock. Nothing is changed unless every group allows it.
  for v_group in select group_id from public.group_members where user_id = p_user order by group_id loop
    perform public.lock_group(v_group);
    select role::text into v_role from public.group_members where group_id = v_group and user_id = p_user;
    select count(*) into v_members from public.group_members where group_id = v_group;
    if v_role = 'owner' and v_members > 1 then
      -- The group needs an owner. They must hand it over (or remove everyone) first.
      raise exception using errcode = 'P0001', message = 'owner_required';
    end if;
  end loop;

  -- The locks are held until the end, so the counts cannot change any more.
  for v_group in select group_id from public.group_members where user_id = p_user order by group_id loop
    select count(*) into v_members from public.group_members where group_id = v_group;
    if v_members = 1 then
      delete from public.groups where id = v_group; -- nobody left to keep it for
      v_deleted := v_deleted || v_group;
    else
      delete from public.group_members where group_id = v_group and user_id = p_user;
      insert into public.audit_log (group_id, actor_id, action, target)
      values (v_group, p_user, 'member.left', jsonb_build_object('user_id', p_user, 'account_deleted', true));
    end if;
  end loop;

  return v_deleted;
end;
$$;

revoke execute on function public.remove_from_all_groups(uuid) from public, anon, authenticated;
grant execute on function public.remove_from_all_groups(uuid) to service_role;
