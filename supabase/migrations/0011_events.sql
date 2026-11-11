-- Events after approval: asking to be absent, changing or cancelling the event, recording who
-- came, and closing the event.
--
-- Attendance is expected by default. A member who cannot come asks the group; the others vote.
-- Small details can be edited freely by the organizer, but moving or cancelling the event is a
-- group decision, because everyone has committed to the date.

create table public.absence_requests (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  -- Visible to the group: they are voting on it.
  reason     text not null check (char_length(reason) between 1 and 280),
  status     text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'void')),
  ballot_id  uuid references public.ballots (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index one_pending_absence_request on public.absence_requests (event_id, user_id) where status = 'pending';

-- The event, locked with its group, if the caller is in the group. Raises forbidden otherwise.
create function public.event_for_member(p_event uuid)
returns public.events
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype;
begin
  select * into v_event from public.events where id = p_event;
  if not found or not public.is_member(v_event.group_id) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  perform public.lock_group(v_event.group_id);
  select * into v_event from public.events where id = p_event;
  return v_event;
end;
$$;

-- Same, but the caller must be the event's organizer or a group owner/admin.
create function public.event_for_manager(p_event uuid)
returns public.events
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype := public.event_for_member(p_event);
begin
  if v_event.organizer_id is distinct from auth.uid()
     and not public.has_role(v_event.group_id, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- Absence requests
-- ---------------------------------------------------------------------------

create function public.request_absence(p_event uuid, p_reason text)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user    uuid := auth.uid();
  v_event   public.events%rowtype := public.event_for_member(p_event);
  v_group   public.groups%rowtype;
  v_request uuid := gen_random_uuid();
  v_ballot  uuid;
  v_name    text;
begin
  if p_reason is null or char_length(trim(p_reason)) not between 1 and 280 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if v_event.status <> 'upcoming' or public.app_now() >= v_event.starts_at then
    raise exception using errcode = 'P0001', message = 'event_started';
  end if;
  if exists (select 1 from public.absence_requests
              where event_id = p_event and user_id = v_user and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'already_requested';
  end if;
  if not exists (select 1 from public.event_attendees
                  where event_id = p_event and user_id = v_user and status = 'expected') then
    raise exception using errcode = 'P0001', message = 'not_expected';
  end if;

  select * into v_group from public.groups where id = v_event.group_id;

  insert into public.absence_requests (id, event_id, group_id, user_id, reason)
  values (v_request, p_event, v_event.group_id, v_user, trim(p_reason));

  -- The requester has no vote on their own absence.
  v_ballot := public.open_ballot(
    v_event.group_id, 'absence', v_request,
    least(public.app_now() + make_interval(hours => v_group.voting_hours), v_event.starts_at),
    v_user);

  update public.absence_requests set ballot_id = v_ballot where id = v_request and ballot_id is null;
  -- With nobody eligible to vote the ballot failed on opening, before the request knew its ballot.
  if (select status from public.ballots where id = v_ballot) = 'failed' then
    update public.absence_requests
       set status = 'rejected', decided_at = public.app_now()
     where id = v_request and status = 'pending';
  end if;

  select display_name into v_name from public.profiles where id = v_user;
  perform public.notify_group(v_event.group_id, 'absence_requested',
    v_name || ' can''t make ' || v_event.title,
    'Reason: ' || trim(p_reason) || ' — vote on whether to excuse them.',
    '/g/' || v_event.group_id || '/events/' || p_event, 'absence:' || v_request || ':requested', v_user);

  return v_request;
end;
$$;

create function public.resolve_absence_ballot(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_status  text;
  v_request public.absence_requests%rowtype;
  v_title   text;
begin
  select status into v_status from public.ballots where id = p_ballot;
  select * into v_request from public.absence_requests where ballot_id = p_ballot and status = 'pending';
  if not found then
    return;
  end if;
  select title into v_title from public.events where id = v_request.event_id;

  if v_status = 'passed' then
    update public.absence_requests set status = 'approved', decided_at = public.app_now() where id = v_request.id;
    update public.event_attendees
       set status = 'excused', updated_at = public.app_now()
     where event_id = v_request.event_id and user_id = v_request.user_id and status = 'expected';
  else
    update public.absence_requests set status = 'rejected', decided_at = public.app_now() where id = v_request.id;
  end if;

  perform public.notify(v_request.user_id, v_request.group_id, 'absence_result',
    case when v_status = 'passed' then 'You''re excused from ' || v_title
         else 'The group expects you at ' || v_title end,
    case when v_status = 'passed' then 'Your absence was approved.'
         else 'Your absence request didn''t get enough votes.' end,
    '/g/' || v_request.group_id || '/events/' || v_request.event_id, 'absence:' || v_request.id || ':result');
end;
$$;

-- ---------------------------------------------------------------------------
-- Editing, moving, cancelling
-- ---------------------------------------------------------------------------

-- Small details only. The date, time and title are what people voted on.
create function public.update_event_details(p_event uuid, p_fields jsonb)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype := public.event_for_manager(p_event);
  v_cost  numeric;
begin
  if v_event.status <> 'upcoming' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;

  begin
    v_cost := nullif(p_fields ->> 'cost_per_person', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  if char_length(coalesce(p_fields ->> 'description', '')) > 2000
     or char_length(coalesce(p_fields ->> 'location', '')) > 200
     or char_length(coalesce(p_fields ->> 'notes', '')) > 1000
     or not public.is_http_url(nullif(p_fields ->> 'map_url', ''))
     or not public.is_http_url(nullif(p_fields ->> 'event_url', ''))
     or v_cost not between 0 and 100000 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- Only the keys that were sent are changed.
  update public.events set
    description     = case when p_fields ? 'description'     then nullif(trim(p_fields ->> 'description'), '') else description end,
    location        = case when p_fields ? 'location'        then nullif(trim(p_fields ->> 'location'), '')    else location end,
    notes           = case when p_fields ? 'notes'           then nullif(trim(p_fields ->> 'notes'), '')       else notes end,
    map_url         = case when p_fields ? 'map_url'         then nullif(trim(p_fields ->> 'map_url'), '')     else map_url end,
    event_url       = case when p_fields ? 'event_url'       then nullif(trim(p_fields ->> 'event_url'), '')   else event_url end,
    cost_per_person = case when p_fields ? 'cost_per_person' then v_cost                                       else cost_per_person end
  where id = p_event;
end;
$$;

-- Opens a group vote on moving or cancelling an event.
create function public.open_event_ballot(p_event uuid, p_kind text, p_payload jsonb, p_title text)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype := public.event_for_manager(p_event);
  v_group public.groups%rowtype;
  v_ballot uuid;
begin
  if v_event.status <> 'upcoming' or public.app_now() >= v_event.starts_at then
    raise exception using errcode = 'P0001', message = 'event_started';
  end if;
  if exists (select 1 from public.ballots
              where subject_id = p_event and kind in ('event_change', 'event_cancel') and status = 'open') then
    raise exception using errcode = 'P0001', message = 'ballot_open';
  end if;

  select * into v_group from public.groups where id = v_event.group_id;
  v_ballot := public.open_ballot(
    v_event.group_id, p_kind, p_event,
    least(public.app_now() + make_interval(hours => v_group.voting_hours), v_event.starts_at),
    null, p_payload);

  perform public.notify_group(v_event.group_id, 'event_change_requested',
    p_title || v_event.title,
    'Vote Yes or No. It needs more than half of the group.',
    '/g/' || v_event.group_id || '/events/' || p_event, 'ballot:' || v_ballot || ':opened', auth.uid());

  return v_ballot;
end;
$$;

create function public.request_event_change(p_event uuid, p_starts_at timestamptz, p_ends_at timestamptz default null)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if p_starts_at is null or p_starts_at <= public.app_now()
     or (p_ends_at is not null and p_ends_at <= p_starts_at) then
    -- Checked before the permission lookup would be wasteful; do the lookup first for the right error.
    perform public.event_for_manager(p_event);
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  return public.open_event_ballot(p_event, 'event_change',
    jsonb_build_object('starts_at', p_starts_at, 'ends_at', p_ends_at), 'New date proposed for ');
end;
$$;

create function public.request_event_cancel(p_event uuid)
returns uuid
language sql security definer
set search_path = public, extensions
as $$
  select public.open_event_ballot(p_event, 'event_cancel', '{}'::jsonb, 'Vote: cancel ');
$$;

create function public.resolve_event_change_ballot(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot public.ballots%rowtype;
  v_event  public.events%rowtype;
  v_zone   text;
begin
  select * into v_ballot from public.ballots where id = p_ballot;
  select * into v_event from public.events where id = v_ballot.subject_id and status = 'upcoming';
  if not found then
    return;
  end if;
  select timezone into v_zone from public.groups where id = v_event.group_id;

  if v_ballot.status = 'passed' then
    update public.events
       set starts_at = (v_ballot.payload ->> 'starts_at')::timestamptz,
           ends_at   = (v_ballot.payload ->> 'ends_at')::timestamptz
     where id = v_event.id;
  end if;

  perform public.notify_group(v_event.group_id, 'event_change_result',
    case when v_ballot.status = 'passed' then v_event.title || ' has a new date'
         else v_event.title || ' keeps its date' end,
    case when v_ballot.status = 'passed'
         then to_char((v_ballot.payload ->> 'starts_at')::timestamptz at time zone v_zone, 'FMDay FMDD FMMonth, HH24:MI')
              || '. Approved absences still count.'
         else 'The change didn''t get enough votes.' end,
    '/g/' || v_event.group_id || '/events/' || v_event.id, 'ballot:' || p_ballot || ':result');
end;
$$;

create function public.resolve_event_cancel_ballot(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot  public.ballots%rowtype;
  v_event   public.events%rowtype;
  v_request record;
begin
  select * into v_ballot from public.ballots where id = p_ballot;
  select * into v_event from public.events where id = v_ballot.subject_id and status = 'upcoming';
  if not found then
    return;
  end if;

  if v_ballot.status = 'passed' then
    update public.events set status = 'cancelled', cancelled_at = public.app_now() where id = v_event.id;

    -- A cancelled event counts against nobody: no attendance records remain.
    delete from public.event_attendees where event_id = v_event.id;

    for v_request in
      select id, ballot_id from public.absence_requests where event_id = v_event.id and status = 'pending'
    loop
      perform public.cancel_ballot(v_request.ballot_id);
      update public.absence_requests set status = 'void', decided_at = public.app_now() where id = v_request.id;
    end loop;
  end if;

  perform public.notify_group(v_event.group_id, 'event_change_result',
    case when v_ballot.status = 'passed' then v_event.title || ' is cancelled'
         else v_event.title || ' is still on' end,
    case when v_ballot.status = 'passed' then 'The group voted to cancel it.'
         else 'Cancelling didn''t get enough votes.' end,
    '/g/' || v_event.group_id || '/events/' || v_event.id, 'ballot:' || p_ballot || ':result');
end;
$$;

-- ---------------------------------------------------------------------------
-- Attendance and closing
-- ---------------------------------------------------------------------------

-- Manual attendance, by the organizer or an admin. Also used for corrections after closing.
create function public.mark_attendance(p_event uuid, p_user uuid, p_status text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype := public.event_for_manager(p_event);
  v_old   text;
begin
  if p_status is null or p_status not in ('attended', 'missed', 'excused', 'not_verified') then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if v_event.status = 'cancelled' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;
  if public.app_now() < v_event.starts_at then
    raise exception using errcode = 'P0001', message = 'event_not_started';
  end if;

  select status into v_old from public.event_attendees where event_id = p_event and user_id = p_user;
  if v_old is null then
    raise exception using errcode = 'P0001', message = 'not_expected';
  end if;

  update public.event_attendees
     set status = p_status, method = 'manual', updated_by = auth.uid(), updated_at = public.app_now()
   where event_id = p_event and user_id = p_user;

  perform public.log_audit(v_event.group_id, 'attendance.marked',
    jsonb_build_object('event_id', p_event, 'user_id', p_user, 'from', v_old, 'to', p_status));
end;
$$;

-- Closes an event and settles everyone still marked 'expected'.
create function public.finalize_event(p_event uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot  uuid;
  v_checked boolean;
begin
  -- An absence the group never decided counts as rejected.
  for v_ballot in
    select r.ballot_id from public.absence_requests r
     where r.event_id = p_event and r.status = 'pending'
  loop
    perform public.evaluate_ballot(v_ballot, true);
  end loop;

  -- "Missed" is only fair if attendance was actually taken. If nobody was recorded as
  -- present, the organizer never checked, and nobody is blamed for that.
  select exists (select 1 from public.event_attendees where event_id = p_event and status = 'attended')
    into v_checked;

  update public.event_attendees
     set status = case when v_checked then 'missed' else 'not_verified' end, updated_at = public.app_now()
   where event_id = p_event and status = 'expected';

  update public.events set status = 'completed', completed_at = public.app_now()
   where id = p_event and status = 'upcoming';
end;
$$;

create function public.complete_event(p_event uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event public.events%rowtype := public.event_for_manager(p_event);
begin
  if v_event.status <> 'upcoming' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;
  if public.app_now() < v_event.starts_at then
    raise exception using errcode = 'P0001', message = 'event_not_started';
  end if;
  perform public.finalize_event(p_event);
end;
$$;

-- Time-based event work (called by the scheduled job).
create function public.finalize_due_events(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_event record;
  v_row   record;
  v_count int := 0;
begin
  -- At the start of an event, votes about it are over: undecided absences are rejected and
  -- an undecided change or cancellation fails.
  for v_row in
    select b.id, b.group_id
      from public.ballots b
      join public.events e on e.status = 'upcoming' and e.starts_at <= public.app_now()
     where b.status = 'open'
       and (p_group is null or b.group_id = p_group)
       and ((b.kind in ('event_change', 'event_cancel') and b.subject_id = e.id)
         or (b.kind = 'absence' and b.subject_id in (select r.id from public.absence_requests r where r.event_id = e.id)))
  loop
    perform public.lock_group(v_row.group_id);
    perform public.evaluate_ballot(v_row.id, true);
  end loop;

  -- A day after it ended (or 28 hours after it began, when no end was given) it closes itself.
  for v_event in
    select id, group_id from public.events
     where status = 'upcoming'
       and coalesce(ends_at, starts_at + interval '4 hours') + interval '24 hours' <= public.app_now()
       and (p_group is null or group_id = p_group)
  loop
    perform public.lock_group(v_event.group_id);
    perform public.finalize_event(v_event.id);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.absence_requests from anon, authenticated;
grant select on public.absence_requests to authenticated;
grant all on public.absence_requests to service_role;

alter table public.absence_requests enable row level security;

create policy "absence_requests: visible to members"
  on public.absence_requests for select to authenticated using (public.is_member(group_id));

revoke execute on function public.event_for_member(uuid) from public, anon, authenticated;
revoke execute on function public.event_for_manager(uuid) from public, anon, authenticated;
revoke execute on function public.resolve_absence_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.open_event_ballot(uuid, text, jsonb, text) from public, anon, authenticated;
revoke execute on function public.resolve_event_change_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.resolve_event_cancel_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.finalize_event(uuid) from public, anon, authenticated;
revoke execute on function public.finalize_due_events(uuid) from public, anon, authenticated;

revoke execute on function public.request_absence(uuid, text) from public, anon;
revoke execute on function public.update_event_details(uuid, jsonb) from public, anon;
revoke execute on function public.request_event_change(uuid, timestamptz, timestamptz) from public, anon;
revoke execute on function public.request_event_cancel(uuid) from public, anon;
revoke execute on function public.mark_attendance(uuid, uuid, text) from public, anon;
revoke execute on function public.complete_event(uuid) from public, anon;
grant execute on function public.request_absence(uuid, text) to authenticated;
grant execute on function public.update_event_details(uuid, jsonb) to authenticated;
grant execute on function public.request_event_change(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.request_event_cancel(uuid) to authenticated;
grant execute on function public.mark_attendance(uuid, uuid, text) to authenticated;
grant execute on function public.complete_event(uuid) to authenticated;
