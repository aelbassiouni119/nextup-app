-- Changing who organizes a week: volunteers (the group votes), swaps (the other member
-- agrees), and admin overrides (logged).
--
-- Fairness rule: someone who is replaced gets their turn back; someone who steps in uses up
-- their own turn if they had not had one yet in this cycle.

create table public.volunteer_requests (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references public.weekly_rounds (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'closed')),
  ballot_id  uuid references public.ballots (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index one_pending_volunteer_request on public.volunteer_requests (round_id, user_id) where status = 'pending';

create table public.organizer_swap_requests (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references public.weekly_rounds (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  from_user  uuid not null references public.profiles (id) on delete cascade,
  to_user    uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  -- An unanswered request stops counting after a day (or when the week ends, if sooner).
  expires_at timestamptz not null,
  decided_at timestamptz
);

-- The 12 hours of breathing room after a takeover vote or swap is settled are given once
-- per round, so asking again and again cannot keep pushing the deadline out.
alter table public.weekly_rounds add column grace_used boolean not null default false;

create unique index one_pending_swap_per_round on public.organizer_swap_requests (round_id) where status = 'pending';

-- The proposal deadline waits while the group is deciding who the organizer is.
create or replace function public.deadline_is_paused(p_round uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (select 1 from public.volunteer_requests where round_id = p_round and status = 'pending')
      or exists (select 1 from public.organizer_swap_requests
                  where round_id = p_round and status = 'pending' and expires_at > public.app_now());
$$;

-- After such a decision the organizer has at least 12 hours left, counted from the moment
-- it was settled (`p_from`). Given once per round, and never after the week has ended.
create function public.grant_grace(p_round uuid, p_from timestamptz default null)
returns void
language sql security definer
set search_path = public, extensions
as $$
  update public.weekly_rounds
     set proposal_deadline = greatest(proposal_deadline, coalesce(p_from, public.app_now()) + interval '12 hours'),
         grace_used = true
   where id = p_round and status = 'awaiting_proposal'
     and not grace_used
     and coalesce(p_from, public.app_now()) < ends_at;
$$;

-- Hands the round to `p_new`. `p_responsible` says whether they answer for the deadline
-- (a volunteer or swap partner chose this; someone appointed by an admin did not).
create function public.replace_organizer(p_round uuid, p_new uuid, p_responsible boolean default true)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round    public.weekly_rounds%rowtype;
  v_proposal public.activity_proposals%rowtype;
  v_request  record;
begin
  select * into v_round from public.weekly_rounds where id = p_round;

  -- A proposal from the previous organizer that is still being voted on is withdrawn.
  for v_proposal in
    select * from public.activity_proposals where round_id = p_round and status = 'voting'
  loop
    perform public.cancel_ballot(v_proposal.ballot_id);
    update public.activity_proposals set status = 'cancelled', decided_at = public.app_now() where id = v_proposal.id;
  end loop;
  delete from public.activity_proposals where round_id = p_round and status = 'draft';

  -- The member whose turn it was gets it back.
  if v_round.organizer_id is not null and v_round.organizer_id = v_round.original_organizer_id then
    update public.rotation_entries
       set status = 'pending', round_id = null
     where cycle_id = v_round.cycle_id and user_id = v_round.organizer_id and status = 'done';
  end if;

  -- The member stepping in uses theirs, if they still had one.
  update public.rotation_entries e
     set status = 'done', round_id = p_round
    from public.rotation_cycles c
   where c.id = e.cycle_id and c.group_id = v_round.group_id and c.completed_at is null
     and e.user_id = p_new and e.status = 'pending';

  -- Requests that no longer make sense: a swap offered by the old organizer, and the new
  -- organizer's own request to take over.
  update public.organizer_swap_requests
     set status = 'cancelled', decided_at = public.app_now()
   where round_id = p_round and status = 'pending';
  for v_request in
    select id, ballot_id from public.volunteer_requests
     where round_id = p_round and user_id = p_new and status = 'pending'
  loop
    perform public.cancel_ballot(v_request.ballot_id);
    update public.volunteer_requests set status = 'closed', decided_at = public.app_now() where id = v_request.id;
  end loop;

  update public.weekly_rounds
     set organizer_id = p_new,
         status = 'awaiting_proposal',
         claimed = not p_responsible,
         proposal_deadline = greatest(proposal_deadline, public.app_now() + interval '12 hours')
   where id = p_round;
end;
$$;

-- ---------------------------------------------------------------------------
-- Volunteers
-- ---------------------------------------------------------------------------

create function public.request_volunteer(p_round uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user    uuid := auth.uid();
  v_round   public.weekly_rounds%rowtype;
  v_group   public.groups%rowtype;
  v_request uuid := gen_random_uuid();
  v_ballot  uuid;
  v_name    text;
begin
  select * into v_round from public.weekly_rounds where id = p_round;
  if not found or not public.is_member(v_round.group_id) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  perform public.lock_group(v_round.group_id);
  select * into v_round from public.weekly_rounds where id = p_round;
  select * into v_group from public.groups where id = v_round.group_id;

  if v_round.organizer_id = v_user then
    raise exception using errcode = 'P0001', message = 'already_organizer';
  end if;
  if v_round.status not in ('awaiting_proposal', 'voting') or public.app_now() >= v_round.ends_at then
    raise exception using errcode = 'P0001', message = 'round_not_open';
  end if;
  if exists (select 1 from public.volunteer_requests
              where round_id = p_round and user_id = v_user and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'already_requested';
  end if;

  v_ballot := public.open_ballot(
    v_round.group_id, 'volunteer', v_request,
    least(public.app_now() + make_interval(hours => v_group.voting_hours), v_round.ends_at));

  insert into public.volunteer_requests (id, round_id, group_id, user_id, ballot_id)
  values (v_request, p_round, v_round.group_id, v_user, v_ballot);

  select display_name into v_name from public.profiles where id = v_user;
  perform public.notify_group(v_round.group_id, 'volunteer_requested',
    v_name || ' wants to organize this week',
    'Vote Yes or No. It needs more than half of the group.',
    '/g/' || v_round.group_id || '/week', 'volunteer:' || v_request || ':requested', v_user);

  -- With nobody eligible to vote, the ballot failed the moment it opened.
  if (select status from public.ballots where id = v_ballot) <> 'open' then
    update public.volunteer_requests set status = 'rejected', decided_at = public.app_now() where id = v_request;
  end if;

  return v_request;
end;
$$;

create function public.resolve_volunteer_ballot(p_ballot uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_status  text;
  v_request public.volunteer_requests%rowtype;
  v_round   public.weekly_rounds%rowtype;
  v_other   record;
  v_name    text;
begin
  select status into v_status from public.ballots where id = p_ballot;
  select * into v_request from public.volunteer_requests where ballot_id = p_ballot and status = 'pending';
  if not found then
    return;
  end if;
  select * into v_round from public.weekly_rounds where id = v_request.round_id;
  select display_name into v_name from public.profiles where id = v_request.user_id;

  if v_status <> 'passed' then
    update public.volunteer_requests set status = 'rejected', decided_at = public.app_now() where id = v_request.id;
    perform public.grant_grace(v_round.id);
    perform public.notify(v_request.user_id, v_request.group_id, 'volunteer_result',
      'Not this week',
      'Your request to organize didn''t get enough votes.',
      '/g/' || v_request.group_id || '/week', 'volunteer:' || v_request.id || ':result');
    return;
  end if;

  -- Approved too late: the week's activity is already settled (or the week is over).
  if v_round.status not in ('awaiting_proposal', 'voting') then
    update public.volunteer_requests set status = 'closed', decided_at = public.app_now() where id = v_request.id;
    return;
  end if;

  update public.volunteer_requests set status = 'approved', decided_at = public.app_now() where id = v_request.id;

  -- First approval wins: everyone else's request for this week is closed.
  for v_other in
    select id, ballot_id from public.volunteer_requests
     where round_id = v_round.id and status = 'pending' and id <> v_request.id
  loop
    perform public.cancel_ballot(v_other.ballot_id);
    update public.volunteer_requests set status = 'closed', decided_at = public.app_now() where id = v_other.id;
  end loop;

  perform public.replace_organizer(v_round.id, v_request.user_id, true);

  perform public.notify_group(v_request.group_id, 'volunteer_result',
    v_name || ' is organizing this week',
    'The group approved their request.',
    '/g/' || v_request.group_id || '/week', 'volunteer:' || v_request.id || ':result');
end;
$$;

-- ---------------------------------------------------------------------------
-- Swaps
-- ---------------------------------------------------------------------------

create function public.request_swap(p_round uuid, p_to uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round   public.weekly_rounds%rowtype := public.round_for_organizer(p_round);
  v_request uuid;
  v_name    text;
begin
  -- Too late to hand the week over: the deadline or the week itself has passed.
  if public.app_now() >= v_round.proposal_deadline or public.app_now() >= v_round.ends_at then
    raise exception using errcode = 'P0001', message = 'round_not_open';
  end if;
  if p_to is null or p_to = auth.uid() then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if public.role_in_group(v_round.group_id, p_to) is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;
  if exists (select 1 from public.organizer_swap_requests where round_id = p_round and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'already_requested';
  end if;

  if (select count(*) from public.organizer_swap_requests
       where round_id = p_round and from_user = auth.uid()) >= 3 then
    raise exception using errcode = 'P0001', message = 'too_many_requests';
  end if;

  insert into public.organizer_swap_requests (round_id, group_id, from_user, to_user, expires_at)
  values (p_round, v_round.group_id, auth.uid(), p_to,
          least(public.app_now() + interval '24 hours', v_round.ends_at))
  returning id into v_request;

  select display_name into v_name from public.profiles where id = auth.uid();
  perform public.notify(p_to, v_round.group_id, 'swap_requested',
    v_name || ' asks you to take this week',
    'Accept to organize this week instead. They keep their turn for later.',
    '/g/' || v_round.group_id || '/week', 'swap:' || v_request || ':requested');

  return v_request;
end;
$$;

-- The pending swap request, locked together with its group. Raises request_closed otherwise.
create function public.pending_swap(p_request uuid)
returns public.organizer_swap_requests
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_request public.organizer_swap_requests%rowtype;
begin
  select * into v_request from public.organizer_swap_requests where id = p_request;
  if not found or auth.uid() not in (v_request.from_user, v_request.to_user) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  perform public.lock_group(v_request.group_id);
  select * into v_request from public.organizer_swap_requests where id = p_request;
  if v_request.status <> 'pending' then
    raise exception using errcode = 'P0001', message = 'request_closed';
  end if;
  return v_request;
end;
$$;

create function public.respond_swap(p_request uuid, p_accept boolean)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_request public.organizer_swap_requests%rowtype := public.pending_swap(p_request);
  v_round   public.weekly_rounds%rowtype;
  v_name    text;
begin
  if v_request.to_user <> auth.uid() then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  select * into v_round from public.weekly_rounds where id = v_request.round_id;

  if not coalesce(p_accept, false) or v_round.status <> 'awaiting_proposal'
     or v_round.organizer_id is distinct from v_request.from_user then
    update public.organizer_swap_requests set status = 'declined', decided_at = public.app_now() where id = p_request;
    perform public.grant_grace(v_round.id);
    return;
  end if;

  update public.organizer_swap_requests set status = 'accepted', decided_at = public.app_now() where id = p_request;
  perform public.replace_organizer(v_round.id, v_request.to_user, true);
  perform public.log_audit(v_request.group_id, 'rotation.swapped',
    jsonb_build_object('round_id', v_round.id, 'from', v_request.from_user, 'to', v_request.to_user));

  select display_name into v_name from public.profiles where id = v_request.to_user;
  perform public.notify_group(v_request.group_id, 'rotation_changed',
    v_name || ' is organizing this week',
    'They swapped turns with the original organizer.',
    '/g/' || v_request.group_id || '/week', 'swap:' || p_request || ':accepted');
end;
$$;

create function public.cancel_swap(p_request uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_request public.organizer_swap_requests%rowtype := public.pending_swap(p_request);
begin
  if v_request.from_user <> auth.uid() then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  update public.organizer_swap_requests set status = 'cancelled', decided_at = public.app_now() where id = p_request;
  perform public.grant_grace(v_request.round_id);
end;
$$;

-- Swap requests nobody answered (called by the scheduled job).
create function public.expire_swap_requests(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_request public.organizer_swap_requests%rowtype;
  v_count   int := 0;
begin
  for v_request in
    select * from public.organizer_swap_requests
     where status = 'pending' and expires_at <= public.app_now()
       and (p_group is null or group_id = p_group)
  loop
    perform public.lock_group(v_request.group_id);
    update public.organizer_swap_requests
       set status = 'declined', decided_at = public.app_now()
     where id = v_request.id and status = 'pending';
    continue when not found;
    -- Breathing room counts from when the request ran out, not from when the job noticed.
    perform public.grant_grace(v_request.round_id, v_request.expires_at);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin override, for exceptional situations. Always logged and announced.
-- ---------------------------------------------------------------------------

create function public.admin_set_organizer(p_round uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round public.weekly_rounds%rowtype;
  v_name  text;
begin
  select * into v_round from public.weekly_rounds where id = p_round;
  if not found or not public.has_role(v_round.group_id, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  perform public.lock_group(v_round.group_id);
  select * into v_round from public.weekly_rounds where id = p_round;

  if v_round.status not in ('awaiting_proposal', 'abandoned') or public.app_now() >= v_round.ends_at then
    raise exception using errcode = 'P0001', message = 'round_not_open';
  end if;
  if public.role_in_group(v_round.group_id, p_user) is null then
    raise exception using errcode = 'P0001', message = 'not_a_member';
  end if;
  -- "Appointing" the person who already has the week would only lift their deadline.
  if p_user = v_round.organizer_id then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  perform public.replace_organizer(p_round, p_user, false);
  perform public.log_audit(v_round.group_id, 'rotation.admin_override',
    jsonb_build_object('round_id', p_round, 'from', v_round.organizer_id, 'to', p_user));

  select display_name into v_name from public.profiles where id = p_user;
  perform public.notify_group(v_round.group_id, 'rotation_changed',
    v_name || ' is organizing this week',
    'An admin changed this week''s organizer.',
    '/g/' || v_round.group_id || '/week',
    'round:' || p_round || ':override:' || p_user || ':' || extract(epoch from public.app_now())::bigint);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.volunteer_requests, public.organizer_swap_requests from anon, authenticated;
grant select on public.volunteer_requests, public.organizer_swap_requests to authenticated;
grant all on public.volunteer_requests, public.organizer_swap_requests to service_role;

alter table public.volunteer_requests      enable row level security;
alter table public.organizer_swap_requests enable row level security;

create policy "volunteer_requests: visible to members"
  on public.volunteer_requests for select to authenticated using (public.is_member(group_id));
create policy "organizer_swap_requests: visible to members"
  on public.organizer_swap_requests for select to authenticated using (public.is_member(group_id));

revoke execute on function public.grant_grace(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.expire_swap_requests(uuid) from public, anon, authenticated;
revoke execute on function public.replace_organizer(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.resolve_volunteer_ballot(uuid) from public, anon, authenticated;
revoke execute on function public.pending_swap(uuid) from public, anon, authenticated;

revoke execute on function public.request_volunteer(uuid) from public, anon;
revoke execute on function public.request_swap(uuid, uuid) from public, anon;
revoke execute on function public.respond_swap(uuid, boolean) from public, anon;
revoke execute on function public.cancel_swap(uuid) from public, anon;
revoke execute on function public.admin_set_organizer(uuid, uuid) from public, anon;
grant execute on function public.request_volunteer(uuid) to authenticated;
grant execute on function public.request_swap(uuid, uuid) to authenticated;
grant execute on function public.respond_swap(uuid, boolean) to authenticated;
grant execute on function public.cancel_swap(uuid) to authenticated;
grant execute on function public.admin_set_organizer(uuid, uuid) to authenticated;
