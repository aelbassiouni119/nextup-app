-- Phase 2 groundwork: the app clock, per-group loop settings, suspensions, and the ballot engine.

-- ---------------------------------------------------------------------------
-- Clock
-- ---------------------------------------------------------------------------
-- Every time-based decision asks app_now() instead of now(). The offset is 0 in production.
-- It exists so tests and local demos can jump to "next Monday 08:05" without waiting.
-- Only the service role can change it.

create table public.app_clock (
  id             boolean primary key default true check (id),
  offset_seconds double precision not null default 0
);

alter table public.app_clock enable row level security;
revoke all on public.app_clock from anon, authenticated;
grant all on public.app_clock to service_role;

create function public.app_now()
returns timestamptz
language sql stable security definer
set search_path = public, extensions
as $$
  select now() + make_interval(secs => coalesce((select offset_seconds from public.app_clock), 0));
$$;

-- ---------------------------------------------------------------------------
-- Loop settings (admins can change these; defaults follow the design)
-- ---------------------------------------------------------------------------

alter table public.groups
  add column loop_started_at         timestamptz,
  add column week_start_dow          int  not null default 1  check (week_start_dow between 1 and 7),
  add column week_start_time         time not null default '08:00',
  add column proposal_deadline_hours int  not null default 36 check (proposal_deadline_hours between 1 and 120),
  add column voting_hours            int  not null default 48 check (voting_hours between 1 and 168),
  add column resubmit_hours          int  not null default 24 check (resubmit_hours between 1 and 72),
  add column suspension_days         int  not null default 7  check (suspension_days in (7, 14));

-- ---------------------------------------------------------------------------
-- Suspensions: a member who may not vote for a while
-- ---------------------------------------------------------------------------

create table public.member_suspensions (
  id        uuid primary key default gen_random_uuid(),
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  reason    text not null,
  round_id  uuid,
  starts_at timestamptz not null,
  ends_at   timestamptz not null
);

create index member_suspensions_lookup on public.member_suspensions (group_id, user_id, ends_at);

create function public.is_suspended(p_group uuid, p_user uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.member_suspensions
    where group_id = p_group and user_id = p_user
      and starts_at <= public.app_now() and ends_at > public.app_now()
  );
$$;

-- ---------------------------------------------------------------------------
-- Ballots: one engine for every kind of group vote
-- ---------------------------------------------------------------------------
-- A ballot passes when Yes votes reach floor(voters / 2) + 1, where "voters" is the snapshot
-- taken when it opened. People who do not vote therefore count against it.

create table public.ballots (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  kind       text not null check (kind in ('proposal', 'volunteer', 'absence', 'event_change', 'event_cancel')),
  subject_id uuid not null,
  opened_by  uuid,
  opens_at   timestamptz not null,
  closes_at  timestamptz not null,
  threshold  int not null,
  status     text not null default 'open' check (status in ('open', 'passed', 'failed', 'cancelled')),
  closed_at  timestamptz,
  payload    jsonb not null default '{}'::jsonb
);

create index ballots_group_idx on public.ballots (group_id, status);
create index ballots_subject_idx on public.ballots (subject_id);
create index ballots_due_idx on public.ballots (closes_at) where status = 'open';

create table public.ballot_voters (
  ballot_id uuid not null references public.ballots (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  primary key (ballot_id, user_id)
);

create table public.ballot_votes (
  ballot_id  uuid not null references public.ballots (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  choice     boolean not null,
  updated_at timestamptz not null default now(),
  primary key (ballot_id, user_id)
);

create function public.majority_of(p_voters int)
returns int
language sql immutable
as $$
  select p_voters / 2 + 1;
$$;

-- What happens when a ballot is decided. Later migrations replace this with one branch per kind.
create function public.apply_ballot_outcome(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  return;
end;
$$;

-- Decides a ballot if it can be decided. `p_final` means the deadline has passed.
create function public.evaluate_ballot(p_ballot uuid, p_final boolean default false)
returns text
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot public.ballots%rowtype;
  v_voters int;
  v_yes    int;
  v_no     int;
  v_result text;
begin
  select * into v_ballot from public.ballots where id = p_ballot for update;
  if not found or v_ballot.status <> 'open' then
    return v_ballot.status;
  end if;

  select count(*) into v_voters from public.ballot_voters where ballot_id = p_ballot;
  select count(*) filter (where v.choice), count(*) filter (where not v.choice)
    into v_yes, v_no
    from public.ballot_votes v
    join public.ballot_voters s using (ballot_id, user_id)
   where v.ballot_id = p_ballot;

  if v_voters > 0 and v_yes >= v_ballot.threshold then
    v_result := 'passed';
  elsif v_voters = 0 or v_voters - v_no < v_ballot.threshold or p_final then
    v_result := 'failed';
  else
    return 'open';
  end if;

  update public.ballots set status = v_result, closed_at = public.app_now() where id = p_ballot;
  perform public.apply_ballot_outcome(p_ballot);
  return v_result;
end;
$$;

-- Opens a ballot and freezes who may vote on it: current members who are not suspended,
-- minus `p_exclude` (the person the vote is about, where that applies).
create function public.open_ballot(
  p_group     uuid,
  p_kind      text,
  p_subject   uuid,
  p_closes_at timestamptz,
  p_exclude   uuid default null,
  p_payload   jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot uuid := gen_random_uuid();
  v_voters int;
begin
  insert into public.ballots (id, group_id, kind, subject_id, opened_by, opens_at, closes_at, threshold, payload)
  values (v_ballot, p_group, p_kind, p_subject, auth.uid(), public.app_now(), p_closes_at, 1, coalesce(p_payload, '{}'::jsonb));

  insert into public.ballot_voters (ballot_id, user_id)
  select v_ballot, m.user_id
    from public.group_members m
   where m.group_id = p_group
     and m.user_id is distinct from p_exclude
     and not public.is_suspended(p_group, m.user_id);
  get diagnostics v_voters = row_count;

  update public.ballots set threshold = public.majority_of(v_voters) where id = v_ballot;

  if v_voters = 0 then
    perform public.evaluate_ballot(v_ballot);
  end if;

  return v_ballot;
end;
$$;

create function public.cast_vote(p_ballot uuid, p_choice boolean)
returns text
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user   uuid := auth.uid();
  v_ballot public.ballots%rowtype;
begin
  if v_user is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;
  if p_choice is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select * into v_ballot from public.ballots where id = p_ballot;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_a_voter';
  end if;

  perform public.lock_group(v_ballot.group_id);
  select * into v_ballot from public.ballots where id = p_ballot;

  if not exists (select 1 from public.ballot_voters where ballot_id = p_ballot and user_id = v_user) then
    raise exception using errcode = 'P0001', message = 'not_a_voter';
  end if;
  if v_ballot.status <> 'open' or v_ballot.closes_at <= public.app_now() then
    raise exception using errcode = 'P0001', message = 'voting_closed';
  end if;
  if public.is_suspended(v_ballot.group_id, v_user) then
    raise exception using errcode = 'P0001', message = 'suspended';
  end if;

  insert into public.ballot_votes (ballot_id, user_id, choice, updated_at)
  values (p_ballot, v_user, p_choice, public.app_now())
  on conflict (ballot_id, user_id)
  do update set choice = excluded.choice, updated_at = excluded.updated_at;

  return public.evaluate_ballot(p_ballot);
end;
$$;

-- Withdraws an open ballot without an outcome (its subject was overtaken by events).
create function public.cancel_ballot(p_ballot uuid)
returns void
language sql security definer
set search_path = public, extensions
as $$
  update public.ballots
     set status = 'cancelled', closed_at = public.app_now()
   where id = p_ballot and status = 'open';
$$;

-- Someone left the group (or lost their vote): take them out of every open ballot there.
-- The threshold follows the smaller snapshot, which can decide the ballot on the spot.
create function public.drop_voter(p_group uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_ballot uuid;
begin
  for v_ballot in
    select b.id
      from public.ballots b
      join public.ballot_voters s on s.ballot_id = b.id and s.user_id = p_user
     where b.group_id = p_group and b.status = 'open'
  loop
    delete from public.ballot_votes where ballot_id = v_ballot and user_id = p_user;
    delete from public.ballot_voters where ballot_id = v_ballot and user_id = p_user;
    update public.ballots
       set threshold = public.majority_of((select count(*)::int from public.ballot_voters where ballot_id = v_ballot))
     where id = v_ballot;
    perform public.evaluate_ballot(v_ballot);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.member_suspensions, public.ballots, public.ballot_voters, public.ballot_votes
  from anon, authenticated;
grant select on public.member_suspensions, public.ballots, public.ballot_voters, public.ballot_votes
  to authenticated;
grant all on public.member_suspensions, public.ballots, public.ballot_voters, public.ballot_votes
  to service_role;

alter table public.member_suspensions enable row level security;
alter table public.ballots            enable row level security;
alter table public.ballot_voters      enable row level security;
alter table public.ballot_votes       enable row level security;

create policy "member_suspensions: visible to members"
  on public.member_suspensions for select to authenticated
  using (public.is_member(group_id));

create policy "ballots: visible to members"
  on public.ballots for select to authenticated
  using (public.is_member(group_id));

-- Votes are not secret inside a group: members see who may vote and how each person voted.
create policy "ballot_voters: visible to members"
  on public.ballot_voters for select to authenticated
  using (exists (select 1 from public.ballots b where b.id = ballot_id and public.is_member(b.group_id)));

create policy "ballot_votes: visible to members"
  on public.ballot_votes for select to authenticated
  using (exists (select 1 from public.ballots b where b.id = ballot_id and public.is_member(b.group_id)));

revoke execute on function public.majority_of(int) from public, anon, authenticated;
revoke execute on function public.is_suspended(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.apply_ballot_outcome(uuid) from public, anon, authenticated;
revoke execute on function public.evaluate_ballot(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.open_ballot(uuid, text, uuid, timestamptz, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.cancel_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.drop_voter(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.cast_vote(uuid, boolean) from public, anon;
grant execute on function public.cast_vote(uuid, boolean) to authenticated;
grant execute on function public.app_now() to anon, authenticated, service_role;
