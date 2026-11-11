-- The weekly rotation: who organizes which week.
--
-- A "cycle" is one pass through the group. Each member gets an entry with a random position;
-- the next organizer is the pending entry with the lowest position. When no pending entries
-- are left the cycle is complete and a new, freshly shuffled one begins.
--
-- Positions are never shown to clients: the upcoming order is meant to be a surprise.

create table public.rotation_cycles (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  number       int not null,
  started_at   timestamptz not null,
  completed_at timestamptz,
  unique (group_id, number)
);

create unique index one_open_cycle_per_group on public.rotation_cycles (group_id) where completed_at is null;

create table public.weekly_rounds (
  id                    uuid primary key default gen_random_uuid(),
  group_id              uuid not null references public.groups (id) on delete cascade,
  -- The local calendar date the week starts on, in the group's timezone.
  week_start            date not null,
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  cycle_id              uuid references public.rotation_cycles (id) on delete set null,
  original_organizer_id uuid references public.profiles (id) on delete set null,
  -- Null while the week is open for anyone to take.
  organizer_id          uuid references public.profiles (id) on delete set null,
  status                text not null check (status in ('awaiting_proposal', 'voting', 'approved', 'abandoned', 'missed')),
  proposal_deadline     timestamptz not null,
  -- True when the current organizer took over an abandoned week (no penalty if they fail).
  claimed               boolean not null default false,
  -- How many proposals have been submitted for this round.
  attempts              int not null default 0,
  miss_reason           text check (miss_reason in ('organizer_failed', 'all_rejected', 'unclaimed')),
  closed_at             timestamptz,
  created_at            timestamptz not null default now(),
  -- The guarantee that a week never gets two rounds, whatever the scheduler does.
  unique (group_id, week_start)
);

create table public.rotation_entries (
  cycle_id uuid not null references public.rotation_cycles (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  position double precision not null default random(),
  status   text not null default 'pending' check (status in ('pending', 'done', 'removed')),
  round_id uuid references public.weekly_rounds (id) on delete set null,
  primary key (cycle_id, user_id)
);

create table public.skipped_weeks (
  group_id   uuid not null references public.groups (id) on delete cascade,
  week_start date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, week_start)
);

-- ---------------------------------------------------------------------------
-- Week arithmetic
-- ---------------------------------------------------------------------------

-- The instant a group's week starts for a given local date. Going through the group's
-- timezone keeps 08:00 at 08:00 across daylight-saving changes.
create function public.week_start_instant(p_group uuid, p_date date)
returns timestamptz
language sql stable security definer
set search_path = public, extensions
as $$
  select (p_date + g.week_start_time) at time zone g.timezone
    from public.groups g where g.id = p_group;
$$;

-- The week that contains `p_at`: the latest week whose start is not after it.
create function public.week_bounds(p_group uuid, p_at timestamptz)
returns table (week_start date, starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_group public.groups%rowtype;
  v_local date;
  v_date  date;
begin
  select * into v_group from public.groups where id = p_group;
  v_local := (p_at at time zone v_group.timezone)::date;
  -- Most recent date on or before today that falls on the group's start weekday.
  v_date := v_local - ((extract(isodow from v_local)::int - v_group.week_start_dow + 7) % 7);
  if public.week_start_instant(p_group, v_date) > p_at then
    v_date := v_date - 7;
  end if;
  return query select v_date,
                      public.week_start_instant(p_group, v_date),
                      public.week_start_instant(p_group, v_date + 7);
end;
$$;

-- ---------------------------------------------------------------------------
-- Starting, skipping
-- ---------------------------------------------------------------------------

create function public.start_loop(p_group uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  perform public.lock_group(p_group);
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if (select loop_started_at from public.groups where id = p_group) is not null then
    raise exception using errcode = 'P0001', message = 'already_started';
  end if;
  if (select count(*) from public.group_members where group_id = p_group) < 3 then
    raise exception using errcode = 'P0001', message = 'too_few_members';
  end if;

  update public.groups set loop_started_at = public.app_now() where id = p_group;
  perform public.log_audit(p_group, 'loop.started');
end;
$$;

-- Checks that `p_week_start` is a real, not-yet-started week start for the group.
create function public.assert_future_week(p_group uuid, p_week_start date)
returns void
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_dow int;
begin
  select week_start_dow into v_dow from public.groups where id = p_group;
  if p_week_start is null or extract(isodow from p_week_start)::int <> v_dow then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if public.week_start_instant(p_group, p_week_start) <= public.app_now() then
    raise exception using errcode = 'P0001', message = 'week_already_started';
  end if;
end;
$$;

create function public.skip_week(p_group uuid, p_week_start date)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  perform public.lock_group(p_group);
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  perform public.assert_future_week(p_group, p_week_start);

  insert into public.skipped_weeks (group_id, week_start, created_by)
  values (p_group, p_week_start, auth.uid())
  on conflict do nothing;

  perform public.log_audit(p_group, 'week.skipped', jsonb_build_object('week_start', p_week_start));
end;
$$;

create function public.unskip_week(p_group uuid, p_week_start date)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  perform public.lock_group(p_group);
  if not public.has_role(p_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  perform public.assert_future_week(p_group, p_week_start);

  delete from public.skipped_weeks where group_id = p_group and week_start = p_week_start;

  perform public.log_audit(p_group, 'week.unskipped', jsonb_build_object('week_start', p_week_start));
end;
$$;

-- ---------------------------------------------------------------------------
-- Picking the organizer
-- ---------------------------------------------------------------------------

-- The group's open cycle, created (and shuffled) if there is none.
create function public.open_cycle(p_group uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_cycle uuid;
begin
  select id into v_cycle from public.rotation_cycles where group_id = p_group and completed_at is null;
  if v_cycle is not null then
    return v_cycle;
  end if;

  insert into public.rotation_cycles (group_id, number, started_at)
  values (
    p_group,
    coalesce((select max(number) from public.rotation_cycles where group_id = p_group), 0) + 1,
    public.app_now()
  )
  returning id into v_cycle;

  insert into public.rotation_entries (cycle_id, user_id)
  select v_cycle, user_id from public.group_members where group_id = p_group;

  return v_cycle;
end;
$$;

-- Takes the next member whose turn it is and marks their turn as used.
-- The caller must hold the group lock.
create function public.pick_organizer(p_group uuid)
returns table (cycle_id uuid, user_id uuid)
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_cycle uuid;
  v_user  uuid;
begin
  -- At most two passes: the open cycle, then a fresh one if the open cycle was used up.
  for pass in 1..2 loop
    v_cycle := public.open_cycle(p_group);

    select e.user_id into v_user
      from public.rotation_entries e
      join public.group_members m on m.group_id = p_group and m.user_id = e.user_id
     where e.cycle_id = v_cycle and e.status = 'pending'
     order by e.position
     limit 1;

    if v_user is not null then
      update public.rotation_entries e set status = 'done'
       where e.cycle_id = v_cycle and e.user_id = v_user;
      return query select v_cycle, v_user;
      return;
    end if;

    update public.rotation_cycles set completed_at = public.app_now() where id = v_cycle;
  end loop;
end;
$$;

-- A new member joins the cycle that is under way, at a random place among those still to come.
create function public.handle_member_joined()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  insert into public.rotation_entries (cycle_id, user_id)
  select c.id, new.user_id
    from public.rotation_cycles c
   where c.group_id = new.group_id and c.completed_at is null
  on conflict (cycle_id, user_id) do update
    set status = 'pending', position = random()
    where public.rotation_entries.status = 'removed';
  return new;
end;
$$;

create trigger on_member_joined
  after insert on public.group_members
  for each row execute function public.handle_member_joined();

-- ---------------------------------------------------------------------------
-- Creating the week's round (called by the scheduled job)
-- ---------------------------------------------------------------------------

-- `p_group` limits the work to one group; the job runner passes each group in turn so that
-- a problem in one group cannot hold up the others.
create function public.start_due_rounds(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group   public.groups%rowtype;
  v_week    record;
  v_pick    record;
  v_round   uuid;
  v_name    text;
  v_by      text;
  v_deadline timestamptz;
  v_created int := 0;
begin
  for v_group in
    select * from public.groups
     where loop_started_at is not null and (p_group is null or id = p_group)
  loop
    select * into v_week from public.week_bounds(v_group.id, public.app_now());

    -- The week the loop was started in is left alone; the first round is the next one.
    continue when v_week.starts_at <= v_group.loop_started_at;
    continue when exists (select 1 from public.skipped_weeks s
                           where s.group_id = v_group.id and s.week_start = v_week.week_start);
    continue when exists (select 1 from public.weekly_rounds r
                           where r.group_id = v_group.id and r.week_start = v_week.week_start);
    -- Weeks never overlap. After an admin changes the start day, "this week" may claim to have
    -- begun before the previous round ended; that week is left out and the next one counts.
    continue when exists (select 1 from public.weekly_rounds r
                           where r.group_id = v_group.id and r.ends_at > v_week.starts_at);

    perform public.lock_group(v_group.id);
    -- Another run may have created the round while this one waited for the lock.
    continue when exists (select 1 from public.weekly_rounds r
                           where r.group_id = v_group.id and r.week_start = v_week.week_start);

    select * into v_pick from public.pick_organizer(v_group.id);
    continue when v_pick.user_id is null;

    insert into public.weekly_rounds
      (group_id, week_start, starts_at, ends_at, cycle_id, original_organizer_id, organizer_id, status, proposal_deadline)
    values
      (v_group.id, v_week.week_start, v_week.starts_at, v_week.ends_at, v_pick.cycle_id, v_pick.user_id, v_pick.user_id,
       'awaiting_proposal',
       -- If the job only gets to this week late, the organizer still has at least 12 hours.
       greatest(v_week.starts_at + make_interval(hours => v_group.proposal_deadline_hours),
                public.app_now() + interval '12 hours'))
    returning id, proposal_deadline into v_round, v_deadline;

    update public.rotation_entries e set round_id = v_round
     where e.cycle_id = v_pick.cycle_id and e.user_id = v_pick.user_id;

    select display_name into v_name from public.profiles where id = v_pick.user_id;
    v_by := to_char(v_deadline at time zone v_group.timezone, 'FMDay HH24:MI');

    perform public.notify(v_pick.user_id, v_group.id, 'organizer_selected',
      'You''re organizing this week',
      'Propose an activity by ' || v_by || '.',
      '/g/' || v_group.id || '/week', 'round:' || v_round || ':selected');
    perform public.notify_group(v_group.id, 'organizer_selected',
      v_name || ' is organizing this week',
      'Their idea is due by ' || v_by || '.',
      '/g/' || v_group.id || '/week', 'round:' || v_round || ':selected', v_pick.user_id);

    v_created := v_created + 1;
  end loop;

  return v_created;
end;
$$;

-- ---------------------------------------------------------------------------
-- What members may know about the rotation
-- ---------------------------------------------------------------------------

create function public.rotation_overview(p_group uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_cycle uuid;
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  select id into v_cycle from public.rotation_cycles where group_id = p_group and completed_at is null;

  return jsonb_build_object(
    'current', (
      select jsonb_build_object(
               'round_id', r.id, 'week_start', r.week_start, 'status', r.status,
               'organizer_id', r.organizer_id, 'original_organizer_id', r.original_organizer_id)
        from public.weekly_rounds r
       where r.group_id = p_group
       order by r.week_start desc limit 1),
    'done', coalesce((
      select jsonb_agg(e.user_id order by e.user_id)
        from public.rotation_entries e
        join public.group_members m on m.group_id = p_group and m.user_id = e.user_id
       where e.cycle_id = v_cycle and e.status = 'done'), '[]'::jsonb),
    -- Sorted by id on purpose: the real order stays hidden.
    'remaining', coalesce((
      select jsonb_agg(e.user_id order by e.user_id)
        from public.rotation_entries e
        join public.group_members m on m.group_id = p_group and m.user_id = e.user_id
       where e.cycle_id = v_cycle and e.status = 'pending'), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'round_id', r.id, 'week_start', r.week_start, 'status', r.status, 'miss_reason', r.miss_reason,
               'organizer_id', r.organizer_id, 'original_organizer_id', r.original_organizer_id)
             order by r.week_start desc)
        from public.weekly_rounds r where r.group_id = p_group), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.rotation_cycles, public.rotation_entries, public.weekly_rounds, public.skipped_weeks
  from anon, authenticated;
grant select on public.rotation_cycles, public.weekly_rounds, public.skipped_weeks to authenticated;
grant all on public.rotation_cycles, public.rotation_entries, public.weekly_rounds, public.skipped_weeks
  to service_role;

alter table public.rotation_cycles  enable row level security;
alter table public.rotation_entries enable row level security;
alter table public.weekly_rounds    enable row level security;
alter table public.skipped_weeks    enable row level security;

create policy "rotation_cycles: visible to members"
  on public.rotation_cycles for select to authenticated using (public.is_member(group_id));
create policy "weekly_rounds: visible to members"
  on public.weekly_rounds for select to authenticated using (public.is_member(group_id));
create policy "skipped_weeks: visible to members"
  on public.skipped_weeks for select to authenticated using (public.is_member(group_id));
-- rotation_entries: no policy and no grant. Clients learn who is done or remaining only
-- through rotation_overview(), which never reveals positions.

revoke execute on function public.week_start_instant(uuid, date) from public, anon, authenticated;
revoke execute on function public.week_bounds(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.assert_future_week(uuid, date) from public, anon, authenticated;
revoke execute on function public.open_cycle(uuid) from public, anon, authenticated;
revoke execute on function public.pick_organizer(uuid) from public, anon, authenticated;
revoke execute on function public.handle_member_joined() from public, anon, authenticated;
revoke execute on function public.start_due_rounds(uuid) from public, anon, authenticated;

revoke execute on function public.start_loop(uuid) from public, anon;
revoke execute on function public.skip_week(uuid, date) from public, anon;
revoke execute on function public.unskip_week(uuid, date) from public, anon;
revoke execute on function public.rotation_overview(uuid) from public, anon;
grant execute on function public.start_loop(uuid) to authenticated;
grant execute on function public.skip_week(uuid, date) to authenticated;
grant execute on function public.unskip_week(uuid, date) to authenticated;
grant execute on function public.rotation_overview(uuid) to authenticated;
