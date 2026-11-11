-- Admins can adjust how the weekly loop is timed. Changes apply from the next round on;
-- deadlines that are already running keep their time.

create function public.update_loop_settings(p_group uuid, p_fields jsonb)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_dow      int;
  v_time     time;
  v_proposal int;
  v_voting   int;
  v_resubmit int;
  v_suspend  int;
begin
  perform public.lock_group(p_group);
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  begin
    v_dow      := (p_fields ->> 'week_start_dow')::int;
    v_time     := (p_fields ->> 'week_start_time')::time;
    v_proposal := (p_fields ->> 'proposal_deadline_hours')::int;
    v_voting   := (p_fields ->> 'voting_hours')::int;
    v_resubmit := (p_fields ->> 'resubmit_hours')::int;
    v_suspend  := (p_fields ->> 'suspension_days')::int;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  if v_dow is null or v_dow not between 1 and 7
     or v_time is null
     or v_proposal is null or v_proposal not between 1 and 120
     or v_voting is null or v_voting not between 1 and 168
     or v_resubmit is null or v_resubmit not between 1 and 72
     or v_suspend is null or v_suspend not in (7, 14) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- Skips are stored by the date a week starts on. With a new start day those dates are no
  -- longer week starts, so they are dropped; the admin can skip again on the new schedule.
  if v_dow <> (select week_start_dow from public.groups where id = p_group) then
    delete from public.skipped_weeks
     where group_id = p_group and public.week_start_instant(p_group, week_start) > public.app_now();
  end if;

  update public.groups
     set week_start_dow = v_dow,
         week_start_time = v_time,
         proposal_deadline_hours = v_proposal,
         voting_hours = v_voting,
         resubmit_hours = v_resubmit,
         suspension_days = v_suspend
   where id = p_group;

  perform public.log_audit(p_group, 'loop.settings_changed', p_fields);
end;
$$;

revoke execute on function public.update_loop_settings(uuid, jsonb) from public, anon;
grant execute on function public.update_loop_settings(uuid, jsonb) to authenticated;
