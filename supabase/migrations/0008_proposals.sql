-- Activity proposals, the vote on them, and the event an approved proposal becomes.
--
-- A round can see several proposals (attempt 1, 2, ...). At most one is in voting at a time
-- and at most one is ever approved; unique indexes enforce both.

create table public.activity_proposals (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.groups (id) on delete cascade,
  round_id        uuid not null references public.weekly_rounds (id) on delete cascade,
  author_id       uuid references public.profiles (id) on delete set null,
  attempt         int,
  status          text not null default 'draft'
                  check (status in ('draft', 'voting', 'rejected', 'approved', 'cancelled')),
  title           text check (char_length(title) <= 80),
  description     text check (char_length(description) <= 2000),
  starts_at       timestamptz,
  ends_at         timestamptz,
  location        text check (char_length(location) <= 200),
  map_url         text check (char_length(map_url) <= 500),
  event_url       text check (char_length(event_url) <= 500),
  cost_per_person numeric(10, 2) check (cost_per_person between 0 and 100000),
  currency        text check (currency ~ '^[A-Z]{3}$'),
  notes           text check (char_length(notes) <= 1000),
  cover_path      text,
  ballot_id       uuid references public.ballots (id) on delete set null,
  created_at      timestamptz not null default now(),
  submitted_at    timestamptz,
  decided_at      timestamptz
);

create unique index one_approved_proposal_per_round on public.activity_proposals (round_id) where status = 'approved';
create unique index one_voting_proposal_per_round on public.activity_proposals (round_id) where status = 'voting';
create unique index one_draft_per_author_per_round on public.activity_proposals (round_id, author_id) where status = 'draft';
create index activity_proposals_group_idx on public.activity_proposals (group_id, created_at desc);

create table public.events (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.groups (id) on delete cascade,
  round_id        uuid not null unique references public.weekly_rounds (id) on delete cascade,
  proposal_id     uuid not null unique references public.activity_proposals (id) on delete cascade,
  organizer_id    uuid references public.profiles (id) on delete set null,
  title           text not null,
  description     text,
  starts_at       timestamptz not null,
  ends_at         timestamptz,
  location        text,
  map_url         text,
  event_url       text,
  cost_per_person numeric(10, 2),
  currency        text,
  notes           text,
  status          text not null default 'upcoming' check (status in ('upcoming', 'completed', 'cancelled')),
  completed_at    timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now()
);

create index events_group_idx on public.events (group_id, starts_at);

-- Who is expected at an event, and what became of it. Approval of a proposal is not
-- attendance: everyone in the group at that moment starts as 'expected', voters or not.
create table public.event_attendees (
  event_id   uuid not null references public.events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'expected'
             check (status in ('expected', 'excused', 'attended', 'missed', 'not_verified')),
  method     text check (method in ('manual', 'qr')),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Ballot outcomes are handled per kind by a function named resolve_<kind>_ballot.
-- ---------------------------------------------------------------------------

create or replace function public.apply_ballot_outcome(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_kind    text;
  v_handler text;
begin
  select kind into v_kind from public.ballots where id = p_ballot;
  v_handler := 'resolve_' || v_kind || '_ballot';
  if to_regprocedure(format('public.%I(uuid)', v_handler)) is not null then
    execute format('select public.%I($1)', v_handler) using p_ballot;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Drafting and submitting
-- ---------------------------------------------------------------------------

create function public.is_http_url(p_url text)
returns boolean
language sql immutable
as $$
  select p_url is null or (p_url ~* '^https?://[^\s]+$' and char_length(p_url) <= 500);
$$;

-- The round, if the caller is its organizer and it is waiting for a proposal.
create function public.round_for_organizer(p_round uuid)
returns public.weekly_rounds
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round public.weekly_rounds%rowtype;
begin
  select * into v_round from public.weekly_rounds where id = p_round;
  if not found or not public.is_member(v_round.group_id) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  perform public.lock_group(v_round.group_id);
  select * into v_round from public.weekly_rounds where id = p_round;

  if v_round.organizer_id is distinct from auth.uid() then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if v_round.status <> 'awaiting_proposal' then
    raise exception using errcode = 'P0001', message = 'round_not_open';
  end if;
  return v_round;
end;
$$;

-- Saves the organizer's draft for this round (there is one). Fields may be incomplete.
create function public.save_proposal_draft(p_round uuid, p_fields jsonb)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round  public.weekly_rounds%rowtype := public.round_for_organizer(p_round);
  v_starts timestamptz;
  v_ends   timestamptz;
  v_cost   numeric;
  v_id     uuid;
begin
  begin
    v_starts := nullif(p_fields ->> 'starts_at', '')::timestamptz;
    v_ends   := nullif(p_fields ->> 'ends_at', '')::timestamptz;
    v_cost   := nullif(p_fields ->> 'cost_per_person', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  if char_length(coalesce(p_fields ->> 'title', '')) > 80
     or char_length(coalesce(p_fields ->> 'description', '')) > 2000
     or char_length(coalesce(p_fields ->> 'location', '')) > 200
     or char_length(coalesce(p_fields ->> 'notes', '')) > 1000
     or not public.is_http_url(nullif(p_fields ->> 'map_url', ''))
     or not public.is_http_url(nullif(p_fields ->> 'event_url', ''))
     or v_cost not between 0 and 100000
     or coalesce(nullif(p_fields ->> 'currency', ''), 'CHF') !~ '^[A-Z]{3}$' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select id into v_id from public.activity_proposals
   where round_id = p_round and author_id = auth.uid() and status = 'draft';

  if v_id is null then
    insert into public.activity_proposals (group_id, round_id, author_id)
    values (v_round.group_id, p_round, auth.uid())
    returning id into v_id;
  end if;

  update public.activity_proposals
     set title           = nullif(trim(p_fields ->> 'title'), ''),
         description     = nullif(trim(p_fields ->> 'description'), ''),
         starts_at       = v_starts,
         ends_at         = v_ends,
         location        = nullif(trim(p_fields ->> 'location'), ''),
         map_url         = nullif(trim(p_fields ->> 'map_url'), ''),
         event_url       = nullif(trim(p_fields ->> 'event_url'), ''),
         cost_per_person = v_cost,
         currency        = coalesce(nullif(p_fields ->> 'currency', ''),
                                    (select currency from public.groups where id = v_round.group_id)),
         notes           = nullif(trim(p_fields ->> 'notes'), '')
   where id = v_id;

  return v_id;
end;
$$;

-- Puts the draft to a vote. Returns the ballot.
create function public.submit_proposal(p_proposal uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_proposal public.activity_proposals%rowtype;
  v_round    public.weekly_rounds%rowtype;
  v_group    public.groups%rowtype;
  v_ballot   uuid;
  v_name     text;
begin
  select * into v_proposal from public.activity_proposals where id = p_proposal;
  if not found or v_proposal.author_id is distinct from auth.uid() or v_proposal.status <> 'draft' then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  v_round := public.round_for_organizer(v_proposal.round_id);
  select * into v_proposal from public.activity_proposals where id = p_proposal;
  select * into v_group from public.groups where id = v_round.group_id;

  if v_proposal.title is null
     or v_proposal.starts_at is null
     or v_proposal.starts_at <= public.app_now()
     or (v_proposal.ends_at is not null and v_proposal.ends_at <= v_proposal.starts_at) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  v_ballot := public.open_ballot(
    v_round.group_id, 'proposal', p_proposal,
    public.app_now() + make_interval(hours => v_group.voting_hours));

  update public.activity_proposals
     set status = 'voting', attempt = v_round.attempts + 1, ballot_id = v_ballot, submitted_at = public.app_now()
   where id = p_proposal;

  update public.weekly_rounds set status = 'voting', attempts = attempts + 1 where id = v_round.id;

  -- With nobody eligible to vote, the ballot failed the moment it opened, before the proposal
  -- was linked to it. Apply that outcome now, or the round would sit in "voting" forever.
  if (select status from public.ballots where id = v_ballot) <> 'open' then
    perform public.resolve_proposal_ballot(v_ballot);
    return v_ballot;
  end if;

  select display_name into v_name from public.profiles where id = auth.uid();
  perform public.notify_group(v_round.group_id, 'proposal_submitted',
    v_name || ' proposes: ' || v_proposal.title,
    'Vote Yes or No. It needs more than half of the group.',
    '/g/' || v_round.group_id || '/week', 'proposal:' || p_proposal || ':submitted', auth.uid());

  return v_ballot;
end;
$$;

-- ---------------------------------------------------------------------------
-- The outcome of a proposal vote
-- ---------------------------------------------------------------------------

create function public.resolve_proposal_ballot(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_status   text;
  v_proposal public.activity_proposals%rowtype;
  v_round    public.weekly_rounds%rowtype;
  v_group    public.groups%rowtype;
  v_event    uuid;
begin
  select status into v_status from public.ballots where id = p_ballot;
  select * into v_proposal from public.activity_proposals where ballot_id = p_ballot and status = 'voting';
  if not found then
    return;
  end if;
  select * into v_round from public.weekly_rounds where id = v_proposal.round_id;
  select * into v_group from public.groups where id = v_proposal.group_id;

  if v_status = 'passed' then
    update public.activity_proposals set status = 'approved', decided_at = public.app_now() where id = v_proposal.id;
    update public.weekly_rounds set status = 'approved', closed_at = public.app_now() where id = v_round.id;

    insert into public.events
      (group_id, round_id, proposal_id, organizer_id, title, description, starts_at, ends_at,
       location, map_url, event_url, cost_per_person, currency, notes)
    values
      (v_proposal.group_id, v_round.id, v_proposal.id, v_round.organizer_id, v_proposal.title, v_proposal.description,
       v_proposal.starts_at, v_proposal.ends_at, v_proposal.location, v_proposal.map_url, v_proposal.event_url,
       v_proposal.cost_per_person, v_proposal.currency, v_proposal.notes)
    returning id into v_event;

    insert into public.event_attendees (event_id, user_id, updated_at)
    select v_event, m.user_id, public.app_now() from public.group_members m where m.group_id = v_proposal.group_id;

    perform public.notify_group(v_proposal.group_id, 'proposal_approved',
      v_proposal.title || ' is on',
      to_char(v_proposal.starts_at at time zone v_group.timezone, 'FMDay FMDD FMMonth, HH24:MI')
        || '. Everyone is expected. Can''t make it? Ask the group.',
      '/g/' || v_proposal.group_id || '/events/' || v_event, 'proposal:' || v_proposal.id || ':approved');
    return;
  end if;

  -- Rejected.
  update public.activity_proposals set status = 'rejected', decided_at = public.app_now() where id = v_proposal.id;

  if public.app_now() >= v_round.ends_at then
    -- The week is over: no more attempts. The organizer met their deadlines, so no penalty.
    update public.weekly_rounds
       set status = 'missed', miss_reason = 'all_rejected', closed_at = public.app_now()
     where id = v_round.id;
  else
    update public.weekly_rounds
       set status = 'awaiting_proposal',
           proposal_deadline = public.app_now() + make_interval(hours => v_group.resubmit_hours)
     where id = v_round.id;
  end if;

  if v_round.organizer_id is not null then
    perform public.notify(v_round.organizer_id, v_proposal.group_id, 'proposal_rejected',
      'Not this one. Time for another idea.',
      v_proposal.title || ' didn''t get enough votes.',
      '/g/' || v_proposal.group_id || '/week', 'proposal:' || v_proposal.id || ':rejected');
  end if;
  perform public.notify_group(v_proposal.group_id, 'proposal_rejected',
    v_proposal.title || ' wasn''t approved',
    'It didn''t get more than half of the group.',
    '/g/' || v_proposal.group_id || '/week', 'proposal:' || v_proposal.id || ':rejected', v_round.organizer_id);
end;
$$;

-- Closes every ballot whose deadline has passed (called by the scheduled job).
create function public.close_due_ballots(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot record;
  v_count  int := 0;
begin
  for v_ballot in
    select id, group_id from public.ballots
     where status = 'open' and closes_at <= public.app_now()
       and (p_group is null or group_id = p_group)
  loop
    perform public.lock_group(v_ballot.group_id);
    perform public.evaluate_ballot(v_ballot.id, true);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.activity_proposals, public.events, public.event_attendees from anon, authenticated;
grant select on public.activity_proposals, public.events, public.event_attendees to authenticated;
grant all on public.activity_proposals, public.events, public.event_attendees to service_role;

alter table public.activity_proposals enable row level security;
alter table public.events             enable row level security;
alter table public.event_attendees    enable row level security;

-- A draft is private to its author until it is submitted.
create policy "activity_proposals: visible to members, drafts to their author"
  on public.activity_proposals for select to authenticated
  using (public.is_member(group_id) and (status <> 'draft' or author_id = auth.uid()));

create policy "events: visible to members"
  on public.events for select to authenticated
  using (public.is_member(group_id));

create policy "event_attendees: visible to members"
  on public.event_attendees for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_member(e.group_id)));

revoke execute on function public.is_http_url(text) from public, anon, authenticated;
revoke execute on function public.round_for_organizer(uuid) from public, anon, authenticated;
revoke execute on function public.resolve_proposal_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.close_due_ballots(uuid) from public, anon, authenticated;

revoke execute on function public.save_proposal_draft(uuid, jsonb) from public, anon;
revoke execute on function public.submit_proposal(uuid) from public, anon;
grant execute on function public.save_proposal_draft(uuid, jsonb) to authenticated;
grant execute on function public.submit_proposal(uuid) to authenticated;
