-- Groups, roles and membership changes.
--
-- Role rules:
--   owner  - exactly one per group; changes roles, removes anyone else, transfers ownership.
--   admin  - invites, edits group settings, removes plain members.
--   member - takes part; can leave.

create function public.assert_valid_group_fields(
  p_name text, p_description text, p_timezone text, p_currency text
)
returns void
language plpgsql stable
set search_path = public, extensions
as $$
begin
  if p_name is null or char_length(trim(p_name)) not between 1 and 60
     or char_length(coalesce(p_description, '')) > 280
     or p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  if p_timezone is null or not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception using errcode = 'P0001', message = 'invalid_timezone';
  end if;
end;
$$;

create function public.create_group(
  p_name        text,
  p_description text default null,
  p_timezone    text default 'Europe/Zurich',
  p_currency    text default 'CHF'
)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user  uuid := auth.uid();
  v_group uuid;
begin
  if v_user is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;

  perform public.assert_valid_group_fields(p_name, p_description, p_timezone, p_currency);

  if not public.check_rate_limit('create_group:' || v_user, 5, 86400) then
    raise exception using errcode = 'P0001', message = 'too_many_groups';
  end if;

  insert into public.groups (name, description, timezone, currency, created_by)
  values (trim(p_name), nullif(trim(p_description), ''), p_timezone, p_currency, v_user)
  returning id into v_group;

  insert into public.group_members (group_id, user_id, role) values (v_group, v_user, 'owner');

  perform public.log_audit(v_group, 'group.created');
  return v_group;
end;
$$;

create function public.update_group(
  p_group       uuid,
  p_name        text,
  p_description text,
  p_timezone    text,
  p_currency    text
)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  perform public.assert_valid_group_fields(p_name, p_description, p_timezone, p_currency);

  update public.groups
     set name = trim(p_name),
         description = nullif(trim(p_description), ''),
         timezone = p_timezone,
         currency = p_currency
   where id = p_group;

  perform public.log_audit(p_group, 'group.updated');
end;
$$;

-- Role of a user in a group, or null when they are not in it.
create function public.role_in_group(p_group uuid, p_user uuid)
returns text
language sql stable security definer
set search_path = public, extensions
as $$
  select role from public.group_members where group_id = p_group and user_id = p_user;
$$;

-- Serialises every change to one group's membership. Each function below takes this lock
-- before it reads a role, so what it read cannot change before it writes.
create function public.lock_group(p_group uuid)
returns void
language sql security definer
set search_path = public, extensions
as $$
  select 1 from public.groups where id = p_group for update;
$$;

-- Backstop, checked when a transaction commits: a group that has members has an owner.
-- The functions below never break this; the trigger makes sure nothing else can either.
create function public.assert_group_has_owner()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group uuid := coalesce(new.group_id, old.group_id);
begin
  if exists (select 1 from public.group_members where group_id = v_group)
     and not exists (select 1 from public.group_members where group_id = v_group and role = 'owner') then
    raise exception using errcode = 'P0001', message = 'owner_required';
  end if;
  return null;
end;
$$;

create constraint trigger group_keeps_its_owner
  after insert or update or delete on public.group_members
  deferrable initially deferred
  for each row execute function public.assert_group_has_owner();

create function public.set_member_role(p_group uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_my_role     text;
  v_target_role text;
begin
  perform public.lock_group(p_group);
  v_my_role := public.role_in_group(p_group, auth.uid());
  v_target_role := public.role_in_group(p_group, p_user);

  if v_my_role is null or v_my_role = 'member' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  -- Said before the admin check so an admin learns why, not just that they may not.
  if v_target_role = 'owner' then
    raise exception using errcode = 'P0001', message = 'owner_required';
  end if;
  if v_my_role <> 'owner' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if p_role is null or p_role not in ('admin', 'member') then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if v_target_role is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;

  update public.group_members set role = p_role where group_id = p_group and user_id = p_user;

  perform public.log_audit(p_group, 'member.role_changed',
    jsonb_build_object('user_id', p_user, 'from', v_target_role, 'to', p_role));
end;
$$;

create function public.transfer_ownership(p_group uuid, p_new_owner uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_promoted int;
begin
  perform public.lock_group(p_group);

  if coalesce(public.role_in_group(p_group, auth.uid()), '') <> 'owner' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if public.role_in_group(p_group, p_new_owner) is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;
  if p_new_owner = auth.uid() then
    return;
  end if;

  -- Demote first: the one_owner_per_group index never sees two owners.
  update public.group_members set role = 'admin' where group_id = p_group and user_id = auth.uid();
  update public.group_members set role = 'owner' where group_id = p_group and user_id = p_new_owner;
  get diagnostics v_promoted = row_count;
  if v_promoted <> 1 then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;

  perform public.log_audit(p_group, 'group.ownership_transferred',
    jsonb_build_object('to', p_new_owner));
end;
$$;

create function public.remove_member(p_group uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_my_role     text;
  v_target_role text;
begin
  perform public.lock_group(p_group);
  v_my_role := public.role_in_group(p_group, auth.uid());

  if v_my_role is null or v_my_role = 'member' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  v_target_role := public.role_in_group(p_group, p_user);
  if v_target_role is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;
  if v_target_role = 'owner' then
    raise exception using errcode = 'P0001', message = 'owner_required';
  end if;
  if v_my_role = 'admin' and v_target_role <> 'member' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  delete from public.group_members where group_id = p_group and user_id = p_user;

  perform public.log_audit(p_group, 'member.removed', jsonb_build_object('user_id', p_user));
end;
$$;

create function public.leave_group(p_group uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user    uuid := auth.uid();
  v_role    text;
  v_members int;
begin
  -- Lock first: the role read below must still be true when the row is deleted.
  perform public.lock_group(p_group);
  v_role := public.role_in_group(p_group, v_user);

  if v_role is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;

  select count(*) into v_members from public.group_members where group_id = p_group;

  if v_members = 1 then
    delete from public.groups where id = p_group;
    return;
  end if;

  if v_role = 'owner' then
    raise exception using errcode = 'P0001', message = 'owner_required';
  end if;

  delete from public.group_members where group_id = p_group and user_id = v_user;

  perform public.log_audit(p_group, 'member.left', jsonb_build_object('user_id', v_user));
end;
$$;

create function public.update_profile(p_display_name text, p_bio text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;
  if p_display_name is null or char_length(trim(p_display_name)) not between 1 and 40
     or char_length(coalesce(trim(p_bio), '')) > 160 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  update public.profiles
     set display_name = trim(p_display_name),
         bio = nullif(trim(p_bio), '')
   where id = auth.uid();
end;
$$;

revoke execute on function public.assert_valid_group_fields(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.role_in_group(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.lock_group(uuid) from public, anon, authenticated;
revoke execute on function public.assert_group_has_owner() from public, anon, authenticated;

revoke execute on function public.create_group(text, text, text, text) from public, anon;
revoke execute on function public.update_group(uuid, text, text, text, text) from public, anon;
revoke execute on function public.set_member_role(uuid, uuid, text) from public, anon;
revoke execute on function public.transfer_ownership(uuid, uuid) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.leave_group(uuid) from public, anon;
revoke execute on function public.update_profile(text, text) from public, anon;

grant execute on function public.create_group(text, text, text, text) to authenticated;
grant execute on function public.update_group(uuid, text, text, text, text) to authenticated;
grant execute on function public.set_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.transfer_ownership(uuid, uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
grant execute on function public.update_profile(text, text) to authenticated;
