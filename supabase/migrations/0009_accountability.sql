-- Accountability: what happens when the organizer does not deliver.
--
--   * Missing the proposal deadline costs the organizer their vote for a while and is counted
--     in the stats. Their turn in the rotation stays used.
--   * The week does not die: it opens for anyone to take. Whoever takes it gets 24 hours and
--     no penalty if they do not manage either.
--   * A week that ends without an approved activity is recorded as missed.

-- Replaced in the next migration: the deadline waits while a takeover vote or swap is pending.
create function public.deadline_is_paused(p_round uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select false;
$$;

create function public.enforce_proposal_deadlines(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round public.weekly_rounds%rowtype;
  v_group public.groups%rowtype;
  v_until timestamptz;
  v_count int := 0;
begin
  for v_round in
    select * from public.weekly_rounds
     where status = 'awaiting_proposal' and proposal_deadline <= public.app_now()
       and (p_group is null or group_id = p_group)
  loop
    perform public.lock_group(v_round.group_id);
    -- Re-read under the lock: a proposal may have been submitted in the meantime.
    select * into v_round from public.weekly_rounds where id = v_round.id;
    continue when v_round.status <> 'awaiting_proposal'
               or v_round.proposal_deadline > public.app_now()
               or public.deadline_is_paused(v_round.id);

    select * into v_group from public.groups where id = v_round.group_id;

    -- The penalty is only for the member whose turn it was, not for someone who stepped in.
    if not v_round.claimed and v_round.organizer_id is not null then
      v_until := public.app_now() + make_interval(days => v_group.suspension_days);

      insert into public.member_suspensions (group_id, user_id, reason, round_id, starts_at, ends_at)
      values (v_round.group_id, v_round.organizer_id, 'missed_proposal', v_round.id, public.app_now(), v_until);

      perform public.drop_voter(v_round.group_id, v_round.organizer_id);

      perform public.notify(v_round.organizer_id, v_round.group_id, 'suspended',
        'You missed the proposal deadline',
        'You can''t vote until ' || to_char(v_until at time zone v_group.timezone, 'FMDay FMDD FMMonth') || '.',
        '/g/' || v_round.group_id, 'round:' || v_round.id || ':suspended:' || v_round.attempts);

      insert into public.audit_log (group_id, actor_id, action, target)
      values (v_round.group_id, null, 'organizer.missed_deadline',
              jsonb_build_object('round_id', v_round.id, 'user_id', v_round.organizer_id, 'suspended_until', v_until));
    end if;

    delete from public.activity_proposals where round_id = v_round.id and status = 'draft';

    update public.weekly_rounds
       set status = 'abandoned', organizer_id = null, claimed = false
     where id = v_round.id;

    perform public.notify_group(v_round.group_id, 'week_open',
      'This week is open',
      'No idea was proposed in time. Anyone can take the week.',
      '/g/' || v_round.group_id || '/week',
      'round:' || v_round.id || ':open:' || v_round.attempts || ':' || extract(epoch from v_round.proposal_deadline)::bigint);

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- Take over a week nobody is organizing. First come, first served.
create function public.claim_round(p_round uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user  uuid := auth.uid();
  v_round public.weekly_rounds%rowtype;
  v_name  text;
begin
  select * into v_round from public.weekly_rounds where id = p_round;
  if not found or not public.is_member(v_round.group_id) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  perform public.lock_group(v_round.group_id);
  select * into v_round from public.weekly_rounds where id = p_round;

  if v_round.status <> 'abandoned' or public.app_now() >= v_round.ends_at then
    raise exception using errcode = 'P0001', message = 'round_not_open';
  end if;

  update public.weekly_rounds
     set status = 'awaiting_proposal',
         organizer_id = v_user,
         claimed = true,
         -- 24 hours, but never past the end of the week (and never less than an hour).
         proposal_deadline = least(public.app_now() + interval '24 hours',
                                   greatest(v_round.ends_at, public.app_now() + interval '1 hour'))
   where id = p_round;

  -- Stepping in counts as this member's turn if they had not had one yet in this cycle.
  update public.rotation_entries e
     set status = 'done', round_id = p_round
    from public.rotation_cycles c
   where c.id = e.cycle_id and c.group_id = v_round.group_id and c.completed_at is null
     and e.user_id = v_user and e.status = 'pending';

  select display_name into v_name from public.profiles where id = v_user;
  perform public.notify_group(v_round.group_id, 'rotation_changed',
    v_name || ' is taking this week',
    'They have 24 hours to propose an activity.',
    '/g/' || v_round.group_id || '/week', 'round:' || p_round || ':claimed:' || v_user, v_user);
end;
$$;

-- Records weeks that ended without an approved activity.
create function public.close_ended_weeks(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round  public.weekly_rounds%rowtype;
  v_reason text;
  v_count  int := 0;
begin
  for v_round in
    select * from public.weekly_rounds
     where ends_at <= public.app_now() and status in ('abandoned', 'awaiting_proposal')
       and (p_group is null or group_id = p_group)
  loop
    perform public.lock_group(v_round.group_id);
    select * into v_round from public.weekly_rounds where id = v_round.id;
    continue when v_round.status not in ('abandoned', 'awaiting_proposal');
    -- A first proposal that is merely late is handled (and penalised) by the deadline check.
    continue when v_round.status = 'awaiting_proposal' and v_round.attempts = 0;
    -- Likewise a resubmission that is overdue: that is a missed deadline, not "all rejected".
    continue when v_round.status = 'awaiting_proposal' and v_round.proposal_deadline <= public.app_now();

    v_reason := case
      when v_round.status = 'awaiting_proposal' then 'all_rejected'
      when exists (select 1 from public.member_suspensions s
                    where s.round_id = v_round.id and s.reason = 'missed_proposal') then 'organizer_failed'
      else 'unclaimed'
    end;

    delete from public.activity_proposals where round_id = v_round.id and status = 'draft';

    update public.weekly_rounds
       set status = 'missed', miss_reason = v_reason, closed_at = public.app_now()
     where id = v_round.id;

    perform public.notify_group(v_round.group_id, 'week_missed',
      'No activity this week',
      case v_reason
        when 'all_rejected' then 'None of the ideas got enough votes.'
        when 'organizer_failed' then 'No idea was proposed and nobody took the week.'
        else 'Nobody took the week.'
      end,
      '/g/' || v_round.group_id || '/rotation', 'round:' || v_round.id || ':missed');

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- Per-member counts, visible to the whole group. Plain numbers, no ranking.
create function public.group_member_stats(p_group uuid)
returns table (
  user_id          uuid,
  organized        int,
  attended         int,
  excused          int,
  missed           int,
  not_verified     int,
  proposals_missed int,
  suspended_until  timestamptz
)
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  return query
  select
    m.user_id,
    (select count(*)::int from public.events e
      where e.group_id = p_group and e.organizer_id = m.user_id and e.status = 'completed'),
    att.attended, att.excused, att.missed, att.not_verified,
    (select count(*)::int from public.member_suspensions s
      where s.group_id = p_group and s.user_id = m.user_id and s.reason = 'missed_proposal'),
    (select max(s.ends_at) from public.member_suspensions s
      where s.group_id = p_group and s.user_id = m.user_id
        and s.starts_at <= public.app_now() and s.ends_at > public.app_now())
  from public.group_members m
  cross join lateral (
    select count(*) filter (where a.status = 'attended')::int     as attended,
           count(*) filter (where a.status = 'excused')::int      as excused,
           count(*) filter (where a.status = 'missed')::int       as missed,
           count(*) filter (where a.status = 'not_verified')::int as not_verified
      from public.event_attendees a
      join public.events e on e.id = a.event_id
     where e.group_id = p_group and e.status = 'completed' and a.user_id = m.user_id
  ) att
  where m.group_id = p_group;
end;
$$;

revoke execute on function public.deadline_is_paused(uuid) from public, anon, authenticated;
revoke execute on function public.enforce_proposal_deadlines(uuid) from public, anon, authenticated;
revoke execute on function public.close_ended_weeks(uuid) from public, anon, authenticated;

revoke execute on function public.claim_round(uuid) from public, anon;
revoke execute on function public.group_member_stats(uuid) from public, anon;
grant execute on function public.claim_round(uuid) to authenticated;
grant execute on function public.group_member_stats(uuid) to authenticated;
