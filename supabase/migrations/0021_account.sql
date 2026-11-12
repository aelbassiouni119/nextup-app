-- Deleting an account: the person first leaves every group, exactly as if they had tapped
-- "Leave group" in each (their week reopens, their open requests close, votes are recounted).
-- Server only; the app calls it right before removing the sign-in itself.

create function public.remove_from_all_groups(p_user uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_row record;
begin
  -- Checked for every group before anything is changed.
  for v_row in
    select m.group_id, m.role,
           (select count(*) from public.group_members x where x.group_id = m.group_id) as members
      from public.group_members m where m.user_id = p_user
  loop
    if v_row.role = 'owner' and v_row.members > 1 then
      -- The group needs an owner. They must hand it over (or remove everyone) first.
      raise exception using errcode = 'P0001', message = 'owner_required';
    end if;
  end loop;

  for v_row in
    select m.group_id,
           (select count(*) from public.group_members x where x.group_id = m.group_id) as members
      from public.group_members m where m.user_id = p_user
  loop
    perform public.lock_group(v_row.group_id);
    if v_row.members = 1 then
      delete from public.groups where id = v_row.group_id; -- nobody left to keep it for
    else
      delete from public.group_members where group_id = v_row.group_id and user_id = p_user;
      insert into public.audit_log (group_id, actor_id, action, target)
      values (v_row.group_id, p_user, 'member.left', jsonb_build_object('user_id', p_user, 'account_deleted', true));
    end if;
  end loop;
end;
$$;

revoke execute on function public.remove_from_all_groups(uuid) from public, anon, authenticated;
grant execute on function public.remove_from_all_groups(uuid) to service_role;
