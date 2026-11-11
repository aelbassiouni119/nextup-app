-- Membership changes, reminders, and the scheduled job that keeps the weekly loop moving
-- without anyone opening the app.

-- ---------------------------------------------------------------------------
-- When someone leaves or is removed
-- ---------------------------------------------------------------------------

create function public.handle_member_departure()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group uuid := old.group_id;
  v_user  uuid := old.user_id;
  v_round public.weekly_rounds%rowtype;
  v_row   record;
begin
  -- The whole group is being deleted: nothing to tidy up.
  if not exists (select 1 from public.groups where id = v_group) then
    return old;
  end if;

  -- Rotation: no turn for someone who is gone.
  update public.rotation_entries e
     set status = 'removed'
    from public.rotation_cycles c
   where c.id = e.cycle_id and c.group_id = v_group and c.completed_at is null
     and e.user_id = v_user and e.status = 'pending';

  -- Their own week, if it is still undecided, opens for anyone. Leaving is not penalised.
  for v_round in
    select * from public.weekly_rounds
     where group_id = v_group and organizer_id = v_user and status in ('awaiting_proposal', 'voting')
  loop
    for v_row in
      select id, ballot_id from public.activity_proposals where round_id = v_round.id and status = 'voting'
    loop
      perform public.cancel_ballot(v_row.ballot_id);
      update public.activity_proposals set status = 'cancelled', decided_at = public.app_now() where id = v_row.id;
    end loop;
    delete from public.activity_proposals where round_id = v_round.id and status = 'draft';

    update public.weekly_rounds
       set status = 'abandoned', organizer_id = null, claimed = false
     where id = v_round.id;

    perform public.notify_group(v_group, 'week_open',
      'This week is open',
      'The organizer left the group. Anyone can take the week.',
      '/g/' || v_group || '/week', 'round:' || v_round.id || ':open:left:' || v_user);
  end loop;

  -- Their pending requests.
  for v_row in
    select id, ballot_id, round_id from public.volunteer_requests
     where group_id = v_group and user_id = v_user and status = 'pending'
  loop
    perform public.cancel_ballot(v_row.ballot_id);
    update public.volunteer_requests set status = 'closed', decided_at = public.app_now() where id = v_row.id;
    perform public.grant_grace(v_row.round_id);
  end loop;

  for v_row in
    select id, round_id from public.organizer_swap_requests
     where group_id = v_group and status = 'pending' and v_user in (from_user, to_user)
  loop
    update public.organizer_swap_requests set status = 'cancelled', decided_at = public.app_now() where id = v_row.id;
    perform public.grant_grace(v_row.round_id);
  end loop;

  for v_row in
    select id, ballot_id from public.absence_requests
     where group_id = v_group and user_id = v_user and status = 'pending'
  loop
    perform public.cancel_ballot(v_row.ballot_id);
    update public.absence_requests set status = 'void', decided_at = public.app_now() where id = v_row.id;
  end loop;

  -- Only now their votes: everything of their own was withdrawn above, so their leaving
  -- cannot tip a vote about themselves. Thresholds follow the smaller group.
  perform public.drop_voter(v_group, v_user);

  -- Not expected at what is still to come; records of past events stay.
  delete from public.event_attendees a
   using public.events e
   where e.id = a.event_id and e.group_id = v_group and e.status = 'upcoming' and a.user_id = v_user;

  return old;
end;
$$;

create trigger on_member_departed
  after delete on public.group_members
  for each row execute function public.handle_member_departure();

-- ---------------------------------------------------------------------------
-- Reminders. Each is keyed so that it is delivered once however often the job runs.
-- ---------------------------------------------------------------------------

create function public.send_due_reminders(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_now   timestamptz := public.app_now();
  v_sent  int := 0;
  v_count int;
begin
  -- The organizer, six hours before their proposal is due.
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select r.organizer_id, r.group_id, 'proposal_deadline_soon',
         'Your idea is due soon',
         'Propose an activity by ' || to_char(r.proposal_deadline at time zone g.timezone, 'FMDay HH24:MI') || '.',
         '/g/' || r.group_id || '/week',
         'round:' || r.id || ':deadline:' || r.attempts || ':' || extract(epoch from r.proposal_deadline)::bigint,
         v_now
    from public.weekly_rounds r
    join public.groups g on g.id = r.group_id
   where r.status = 'awaiting_proposal' and r.organizer_id is not null
     and r.proposal_deadline - interval '6 hours' <= v_now and r.proposal_deadline > v_now
     and (p_group is null or r.group_id = p_group)
     and not public.deadline_is_paused(r.id)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  v_sent := v_sent + v_count;

  -- Voters who have not voted, twelve hours before a vote closes.
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select s.user_id, b.group_id, 'vote_reminder',
         'A vote is closing soon',
         'You haven''t voted yet. Not voting counts against it.',
         case
           when b.kind in ('event_change', 'event_cancel') then '/g/' || b.group_id || '/events/' || b.subject_id
           when b.kind = 'absence' then '/g/' || b.group_id || '/events/'
                || (select a.event_id from public.absence_requests a where a.id = b.subject_id)
           -- The vote may belong to last week's round: point at that round, not "this week".
           when b.kind = 'volunteer' then '/g/' || b.group_id || '/week?round='
                || (select v.round_id from public.volunteer_requests v where v.id = b.subject_id)
           else '/g/' || b.group_id || '/week?round='
                || (select p.round_id from public.activity_proposals p where p.id = b.subject_id)
         end,
         'ballot:' || b.id || ':remind',
         v_now
    from public.ballots b
    join public.ballot_voters s on s.ballot_id = b.id
   where b.status = 'open'
     and b.closes_at - interval '12 hours' <= v_now and b.closes_at > v_now
     and (p_group is null or b.group_id = p_group)
     and not exists (select 1 from public.ballot_votes v where v.ballot_id = b.id and v.user_id = s.user_id)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  v_sent := v_sent + v_count;

  -- Everyone still expected, a day before and two hours before the event.
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select a.user_id, e.group_id, 'event_reminder',
         e.title || case when w.hours = 24 then ' is tomorrow' else ' starts in 2 hours' end,
         to_char(e.starts_at at time zone g.timezone, 'FMDay HH24:MI')
           || coalesce(' · ' || e.location, ''),
         '/g/' || e.group_id || '/events/' || e.id,
         -- The start time is part of the key, so a moved event reminds again.
         'event:' || e.id || ':' || w.hours || 'h:' || extract(epoch from e.starts_at)::bigint,
         v_now
    from public.events e
    join public.groups g on g.id = e.group_id
    join public.event_attendees a on a.event_id = e.id and a.status = 'expected'
    cross join (values (24), (2)) as w (hours)
   where e.status = 'upcoming'
     and e.starts_at - make_interval(hours => w.hours) <= v_now and e.starts_at > v_now
     and (p_group is null or e.group_id = p_group)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  v_sent := v_sent + v_count;

  return v_sent;
end;
$$;

-- ---------------------------------------------------------------------------
-- The job runner
-- ---------------------------------------------------------------------------

create table public.job_failures (
  id         bigint generated always as identity primary key,
  step       text not null,
  message    text not null,
  created_at timestamptz not null default now()
);

alter table public.job_failures enable row level security;
revoke all on public.job_failures from anon, authenticated;
grant all on public.job_failures to service_role;

-- Runs one step for one group. If it fails, the failure is logged and -1 is returned; the
-- other groups and the other steps still run.
create function public.run_job_step(p_step text, p_group uuid)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_count int;
begin
  execute format('select public.%I($1)', p_step) into v_count using p_group;
  return coalesce(v_count, 0);
exception when others then
  insert into public.job_failures (step, message)
  values (p_step, 'group ' || p_group || ': ' || sqlerrm);
  return -1;
end;
$$;

-- Everything time-based, group by group, in dependency order. Safe to run at any time and
-- any number of times: every step only acts on what is due and not yet handled.
-- Returns how much each step did, plus the number of failures.
create function public.run_due_jobs()
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_steps constant text[] := array[
    'close_due_ballots',           -- votes whose time is up
    'expire_swap_requests',        -- swap requests nobody answered
    'enforce_proposal_deadlines',  -- organizers who did not propose
    'close_ended_weeks',           -- weeks that ended without an activity
    'finalize_due_events',         -- events that are over
    'start_due_rounds',            -- this week's organizer
    'send_due_reminders'
  ];
  v_group    uuid;
  v_step     text;
  v_count    int;
  v_failures int := 0;
  v_result   jsonb := '{}'::jsonb;
begin
  -- Two runs at once would only wait on each other's locks; make them take turns instead.
  perform pg_advisory_xact_lock(hashtext('next-up-jobs'));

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

revoke execute on function public.handle_member_departure() from public, anon, authenticated;
revoke execute on function public.send_due_reminders(uuid) from public, anon, authenticated;
revoke execute on function public.run_job_step(text, uuid) from public, anon, authenticated;
revoke execute on function public.run_due_jobs() from public, anon, authenticated;
grant execute on function public.run_due_jobs() to service_role;

-- ---------------------------------------------------------------------------
-- Schedule: every five minutes, inside the database, so it runs whether or not anyone
-- has the app open.
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;

select cron.schedule('next-up-jobs', '*/5 * * * *', 'select public.run_due_jobs()');
