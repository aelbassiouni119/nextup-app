-- Event check-in: the organizer shows a code that changes every few seconds; each member
-- scans it (or types its six digits) on their own phone to record that they are there.
--
-- What it proves: that a signed-in member on the event's list saw a code that was on the
-- organizer's screen within the last 20 seconds. That discourages checking in from
-- elsewhere; it cannot prove someone is physically in the room.

create table public.checkin_sessions (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  started_by uuid references public.profiles (id) on delete set null,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  ended_at   timestamptz
);

create unique index one_live_checkin_per_event on public.checkin_sessions (event_id) where ended_at is null;

create table public.checkin_challenges (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.checkin_sessions (id) on delete cascade,
  -- The value inside the QR code. It lives 20 seconds and works once, and this table is not
  -- readable by any client, so it is kept as is: the organizer's screen needs it back.
  token      text not null unique,
  short_code text not null,
  issued_at  timestamptz not null,
  expires_at timestamptz not null,
  used_by    uuid references public.profiles (id) on delete set null,
  used_at    timestamptz
);

create index checkin_challenges_session_idx on public.checkin_challenges (session_id, expires_at desc);

-- The session, locked with its group, if the caller runs this event (organizer, owner, admin).
create function public.checkin_session_for_manager(p_session uuid)
returns public.checkin_sessions
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_session public.checkin_sessions%rowtype;
begin
  select * into v_session from public.checkin_sessions where id = p_session;
  if not found then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  perform public.event_for_manager(v_session.event_id); -- raises forbidden for everyone else
  select * into v_session from public.checkin_sessions where id = p_session;
  return v_session;
end;
$$;

create function public.start_checkin(p_event uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event   public.events%rowtype := public.event_for_manager(p_event);
  v_session uuid;
begin
  if v_event.status <> 'upcoming' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;
  if public.app_now() < v_event.starts_at - interval '60 minutes' then
    raise exception using errcode = 'P0001', message = 'event_not_started';
  end if;

  select id into v_session from public.checkin_sessions
   where event_id = p_event and ended_at is null and expires_at > public.app_now();
  if v_session is not null then
    return v_session;
  end if;

  update public.checkin_sessions set ended_at = public.app_now() where event_id = p_event and ended_at is null;

  insert into public.checkin_sessions (event_id, group_id, started_by, started_at, expires_at)
  values (p_event, v_event.group_id, auth.uid(), public.app_now(),
          greatest(v_event.starts_at, public.app_now()) + interval '4 hours')
  returning id into v_session;

  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select a.user_id, v_event.group_id, 'checkin_open',
         'Check-in is open for ' || v_event.title,
         'Scan the code on the organizer''s phone when you arrive.',
         '/g/' || v_event.group_id || '/events/' || p_event, 'checkin:' || p_event, public.app_now()
    from public.event_attendees a
   where a.event_id = p_event and a.status = 'expected' and a.user_id is distinct from auth.uid()
  on conflict (user_id, dedupe_key) do nothing;

  return v_session;
end;
$$;

create function public.end_checkin(p_session uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_session public.checkin_sessions%rowtype := public.checkin_session_for_manager(p_session);
begin
  update public.checkin_sessions set ended_at = public.app_now() where id = v_session.id and ended_at is null;
end;
$$;

-- Whether codes of this session may still be issued and redeemed.
create function public.checkin_is_live(p_session public.checkin_sessions)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select p_session.ended_at is null
     and p_session.expires_at > public.app_now()
     and exists (select 1 from public.events e where e.id = p_session.event_id and e.status = 'upcoming');
$$;

-- The code for the organizer's screen: the current one while it is unused and still
-- comfortably scannable (more than 5 seconds left), otherwise a new one. A code lives
-- 20 seconds and works once.
create function public.issue_checkin_challenge(p_session uuid)
returns table (token text, short_code text, expires_at timestamptz)
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_session public.checkin_sessions%rowtype := public.checkin_session_for_manager(p_session);
  v_current public.checkin_challenges%rowtype;
  v_token   text;
  v_code    text;
  v_expires timestamptz := public.app_now() + interval '20 seconds';
begin
  if not public.checkin_is_live(v_session) then
    raise exception using errcode = 'P0001', message = 'checkin_closed';
  end if;

  select * into v_current from public.checkin_challenges c
   where c.session_id = p_session and c.used_at is null
     and c.expires_at > public.app_now() + interval '5 seconds'
   order by c.issued_at desc limit 1;
  if found then
    return query select v_current.token, v_current.short_code, v_current.expires_at;
    return;
  end if;

  v_token := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');
  loop
    -- Six digits from the cryptographic generator (not random(), which is predictable).
    v_code := lpad((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
    exit when not exists (
      select 1 from public.checkin_challenges c
       where c.session_id = p_session and c.short_code = v_code and c.expires_at > public.app_now());
  end loop;

  insert into public.checkin_challenges (session_id, token, short_code, issued_at, expires_at)
  values (p_session, v_token, v_code, public.app_now(), v_expires);

  -- Old codes are of no use to anyone.
  delete from public.checkin_challenges c
   where c.session_id = p_session and c.expires_at < public.app_now() - interval '10 minutes';

  return query select v_token, v_code, v_expires;
end;
$$;

-- A member records their own attendance with a code from the organizer's screen.
-- `p_code` is the scanned token, or "<event id>:<six digits>" when typed.
--
-- A refusal is returned as a normal answer ({result: 'refused', reason}) instead of an error,
-- so that the attempt is counted by the rate limit even when the code was wrong.
create function public.redeem_checkin(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user      uuid := auth.uid();
  v_challenge public.checkin_challenges%rowtype;
  v_session   public.checkin_sessions%rowtype;
  v_event     public.events%rowtype;
  v_status    text;
  v_typed     text[];
begin
  if v_user is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;
  if not public.check_rate_limit('checkin:' || v_user, 10, 60) then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;

  v_typed := regexp_match(coalesce(p_code, ''),
    '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}):([0-9]{6})$');
  if v_typed is not null then
    select c.* into v_challenge
      from public.checkin_challenges c
      join public.checkin_sessions s on s.id = c.session_id
     where s.event_id = v_typed[1]::uuid and c.short_code = v_typed[2]
     -- A live code first, so an old one with the same digits cannot shadow it.
     order by (c.expires_at > public.app_now()) desc, c.issued_at desc limit 1;
  else
    select * into v_challenge from public.checkin_challenges where token = p_code;
  end if;
  if v_challenge.id is null then
    return jsonb_build_object('result', 'refused', 'reason', 'checkin_invalid');
  end if;

  select * into v_session from public.checkin_sessions where id = v_challenge.session_id;
  perform public.lock_group(v_session.group_id);
  -- Re-read under the lock: two people may be using the same code at this very moment.
  select * into v_challenge from public.checkin_challenges where id = v_challenge.id;
  select * into v_session from public.checkin_sessions where id = v_challenge.session_id;
  select * into v_event from public.events where id = v_session.event_id;

  if not public.checkin_is_live(v_session) then
    return jsonb_build_object('result', 'refused', 'reason', 'checkin_closed');
  end if;
  if v_challenge.expires_at <= public.app_now() then
    return jsonb_build_object('result', 'refused', 'reason', 'checkin_expired');
  end if;

  -- Always the caller's own record: nobody can check in someone else.
  select status into v_status from public.event_attendees where event_id = v_event.id and user_id = v_user;
  if v_status is null then
    return jsonb_build_object('result', 'refused', 'reason', 'not_expected');
  end if;
  if v_status = 'excused' then
    return jsonb_build_object('result', 'excused', 'event_id', v_event.id, 'title', v_event.title);
  end if;
  if v_status = 'attended' then
    return jsonb_build_object('result', 'already', 'event_id', v_event.id, 'title', v_event.title);
  end if;
  if v_challenge.used_at is not null then
    return jsonb_build_object('result', 'refused', 'reason', 'checkin_used');
  end if;

  update public.checkin_challenges set used_by = v_user, used_at = public.app_now() where id = v_challenge.id;
  update public.event_attendees
     set status = 'attended', method = 'qr', updated_by = v_user, updated_at = public.app_now()
   where event_id = v_event.id and user_id = v_user;

  return jsonb_build_object('result', 'checked_in', 'event_id', v_event.id, 'title', v_event.title);
end;
$$;

-- Closing an event: "attendance was taken" now also holds when a check-in was run, even if
-- nobody scanned. Then everyone left unmarked counts as missed; otherwise as not verified.
create or replace function public.finalize_event(p_event uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot  uuid;
  v_checked boolean;
begin
  for v_ballot in
    select r.ballot_id from public.absence_requests r
     where r.event_id = p_event and r.status = 'pending'
  loop
    perform public.evaluate_ballot(v_ballot, true);
  end loop;

  select exists (select 1 from public.event_attendees where event_id = p_event and status = 'attended')
      or exists (select 1 from public.checkin_sessions where event_id = p_event)
    into v_checked;

  update public.event_attendees
     set status = case when v_checked then 'missed' else 'not_verified' end, updated_at = public.app_now()
   where event_id = p_event and status = 'expected';

  update public.checkin_sessions set ended_at = public.app_now() where event_id = p_event and ended_at is null;

  update public.events set status = 'completed', completed_at = public.app_now()
   where id = p_event and status = 'upcoming';
end;
$$;

-- Ends sessions that ran out, or whose event is over or cancelled (called by the scheduled job).
create function public.expire_checkin_sessions(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_count int;
begin
  -- Same lock order as everything else that touches a group's check-in (group first).
  if p_group is not null then
    perform public.lock_group(p_group);
  end if;
  update public.checkin_sessions s
     set ended_at = public.app_now()
   where s.ended_at is null
     and (p_group is null or s.group_id = p_group)
     and (s.expires_at <= public.app_now()
          or not exists (select 1 from public.events e where e.id = s.event_id and e.status = 'upcoming'));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The caller's own attendance across finished activities, newest first.
create function public.my_attendance(p_group uuid)
returns table (event_id uuid, title text, starts_at timestamptz, status text, method text)
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return query
  select e.id, e.title, e.starts_at, a.status, a.method
    from public.event_attendees a
    join public.events e on e.id = a.event_id
   where e.group_id = p_group and e.status = 'completed' and a.user_id = auth.uid()
   order by e.starts_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- The job runner's steps come from one small function, so that a later migration adds a
-- step by replacing this list instead of re-creating the runner.
-- ---------------------------------------------------------------------------

create function public.job_step_list()
returns text[]
language sql stable
as $$
  select array[
    'close_due_ballots',           -- votes whose time is up
    'expire_swap_requests',        -- swap requests nobody answered
    'enforce_proposal_deadlines',  -- organizers who did not propose
    'close_ended_weeks',           -- weeks that ended without an activity
    'finalize_due_events',         -- events that are over
    'expire_checkin_sessions',     -- check-ins that ran out
    'start_due_rounds',            -- this week's organizer
    'send_due_reminders'
  ];
$$;

revoke execute on function public.job_step_list() from public, anon, authenticated;

create or replace function public.run_due_jobs()
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_steps    text[];
  v_group    uuid;
  v_step     text;
  v_count    int;
  v_failures int := 0;
  v_result   jsonb := '{}'::jsonb;
begin
  -- Two runs at once would only wait on each other's locks; make them take turns instead.
  perform pg_advisory_xact_lock(hashtext('next-up-jobs'));

  v_steps := public.job_step_list();

  foreach v_step in array v_steps loop
    v_result := v_result || jsonb_build_object(v_step, 0);
  end loop;

  for v_group in select id from public.groups order by id loop
    foreach v_step in array v_steps loop
      v_count := public.run_job_step(v_step, v_group);
      if v_count < 0 then
        v_failures := v_failures + 1;
      else
        v_result := jsonb_set(v_result, array[v_step], to_jsonb((v_result ->> v_step)::int + v_count));
      end if;
    end loop;
  end loop;

  return v_result || jsonb_build_object('failures', v_failures);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.checkin_sessions, public.checkin_challenges from anon, authenticated;
grant select on public.checkin_sessions to authenticated;
grant all on public.checkin_sessions, public.checkin_challenges to service_role;

alter table public.checkin_sessions   enable row level security;
alter table public.checkin_challenges enable row level security;

create policy "checkin_sessions: visible to members"
  on public.checkin_sessions for select to authenticated using (public.is_member(group_id));
-- checkin_challenges: no policy and no grant. Codes reach the organizer only through
-- issue_checkin_challenge().

revoke execute on function public.checkin_session_for_manager(uuid) from public, anon, authenticated;
revoke execute on function public.checkin_is_live(public.checkin_sessions) from public, anon, authenticated;
revoke execute on function public.expire_checkin_sessions(uuid) from public, anon, authenticated;

revoke execute on function public.start_checkin(uuid) from public, anon;
revoke execute on function public.end_checkin(uuid) from public, anon;
revoke execute on function public.issue_checkin_challenge(uuid) from public, anon;
revoke execute on function public.redeem_checkin(text) from public, anon;
revoke execute on function public.my_attendance(uuid) from public, anon;
grant execute on function public.start_checkin(uuid) to authenticated;
grant execute on function public.end_checkin(uuid) to authenticated;
grant execute on function public.issue_checkin_challenge(uuid) to authenticated;
grant execute on function public.redeem_checkin(text) to authenticated;
grant execute on function public.my_attendance(uuid) to authenticated;
