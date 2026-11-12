-- The yearly recap: a look back at what the group did, computed on request from what is
-- stored. Nothing is precomputed and nothing is invented.
--
-- Two rules that hold everywhere below:
--   * Hidden photos are never counted or shown here, whether or not the reader has the
--     hidden gallery unlocked.
--   * Awards are positive. Nothing ranks who missed most.

-- The recap itself, without an access check. Internal: called by group_recap (which checks
-- membership) and by the job that announces it.
create function public.recap_data(p_group uuid, p_year int)
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_zone   text;
  v_result jsonb;
begin
  select timezone into v_zone from public.groups where id = p_group;
  if v_zone is null then
    return null;
  end if;

  with
  -- Finished activities of that calendar year, on the group's own clock.
  year_events as (
    select e.*, extract(month from e.starts_at at time zone v_zone)::int as month
      from public.events e
     where e.group_id = p_group and e.status = 'completed'
       and extract(year from e.starts_at at time zone v_zone)::int = p_year
  ),
  attendance as (
    select a.user_id, a.status, a.event_id
      from public.event_attendees a join year_events e on e.id = a.event_id
  ),
  -- Normal photos only: attached to one of the year's activities, or added during the year.
  year_photos as (
    select m.*
      from public.media_assets m
     where m.group_id = p_group and not m.hidden
       and (m.event_id in (select id from year_events)
            or (m.event_id is null and extract(year from m.created_at at time zone v_zone)::int = p_year))
  ),
  members as (select user_id from public.group_members where group_id = p_group),
  per_event as (
    select e.id, e.title, e.starts_at,
           (select count(*) from attendance a where a.event_id = e.id and a.status = 'attended')::int as attended,
           (select count(*) from year_photos p where p.event_id = e.id)::int as photos
      from year_events e
  ),
  -- Awards. Each is the set of current members who share the top value.
  organized as (
    select organizer_id as user_id, count(*)::int as value
      from year_events where organizer_id in (select user_id from members) group by organizer_id
  ),
  showed_up as (
    select user_id, count(*)::int as value
      from attendance
     where status in ('attended', 'missed', 'not_verified') and user_id in (select user_id from members)
     group by user_id
    having count(*) >= 2 and count(*) = count(*) filter (where status = 'attended')
  ),
  uploaded as (
    select uploader_id as user_id, count(*)::int as value
      from year_photos where uploader_id in (select user_id from members) group by uploader_id
  ),
  ideas as (
    select author_id as user_id, count(*)::int as value
      from public.activity_ideas
     where group_id = p_group and author_id in (select user_id from members)
       and extract(year from created_at at time zone v_zone)::int = p_year
     group by author_id
  ),
  awards as (
    select 1 as position, 'planner' as key, (select max(value) from organized) as value,
           (select jsonb_agg(user_id order by user_id) from organized where value = (select max(value) from organized)) as user_ids
    union all
    select 2, 'always_there', (select max(value) from showed_up),
           (select jsonb_agg(user_id order by user_id) from showed_up)
    union all
    select 3, 'photographer', (select max(value) from uploaded),
           (select jsonb_agg(user_id order by user_id) from uploaded where value = (select max(value) from uploaded))
    union all
    select 4, 'idea_machine', (select max(value) from ideas),
           (select jsonb_agg(user_id order by user_id) from ideas where value = (select max(value) from ideas))
  ),
  -- Up to six photos, spread over the year rather than all from one evening.
  spread as (
    select id, path_display, created_at, ntile(6) over (order by created_at) as slice from year_photos
  ),
  highlights as (
    select distinct on (slice) id, path_display, created_at from spread order by slice, created_at
  )
  select case when (select count(*) from year_events) = 0 then null else jsonb_build_object(
    'year', p_year,
    'activities', (select count(*) from year_events),
    'organizers', (select count(distinct organizer_id) from year_events where organizer_id is not null),
    'busiest_month', (select jsonb_build_object('month', month, 'count', count(*))
                        from year_events group by month order by count(*) desc, month limit 1),
    'photos', (select count(*) from year_photos),
    'attendance', (
      select jsonb_build_object(
        'attended', count(*) filter (where status = 'attended'),
        'excused',  count(*) filter (where status = 'excused'),
        'missed',   count(*) filter (where status = 'missed'),
        'rate', case when count(*) filter (where status in ('attended', 'missed')) = 0 then null
                     else round(count(*) filter (where status = 'attended')::numeric
                                / count(*) filter (where status in ('attended', 'missed')), 4) end)
        from attendance),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('category', category, 'count', n) order by n desc, category)
        from (select category, count(*)::int as n from year_events where category is not null group by category) c), '[]'::jsonb),
    'memorable', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', id, 'title', title, 'starts_at', starts_at, 'attended', attended, 'photos', photos)
                       order by photos desc, attended desc, starts_at)
        from (select * from per_event order by photos desc, attended desc, starts_at limit 3) top), '[]'::jsonb),
    'highlights', coalesce((
      select jsonb_agg(jsonb_build_object('asset_id', id, 'path_display', path_display) order by created_at) from highlights), '[]'::jsonb),
    'awards', coalesce((
      select jsonb_agg(jsonb_build_object('key', key, 'user_ids', user_ids, 'value', value) order by position)
        from awards where user_ids is not null), '[]'::jsonb)
  ) end into v_result;

  return v_result;
end;
$$;

-- The recap for members of the group. Null when nothing was finished that year.
create function public.group_recap(p_group uuid, p_year int)
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return public.recap_data(p_group, p_year);
end;
$$;

-- Every year the group has a recap for, newest first.
create function public.recap_years(p_group uuid)
returns int[]
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return coalesce((
    select array_agg(distinct y order by y desc)
      from (select extract(year from e.starts_at at time zone g.timezone)::int as y
              from public.events e join public.groups g on g.id = e.group_id
             where e.group_id = p_group and e.status = 'completed') years), '{}');
end;
$$;

-- In January, from the 1st at 09:00 on the group's clock, tells the group once that last
-- year's recap is ready. Groups with nothing finished last year hear nothing.
create function public.announce_recaps(p_group uuid default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group public.groups%rowtype;
  v_local timestamp;
  v_year  int;
  v_count int := 0;
begin
  for v_group in select * from public.groups where p_group is null or id = p_group loop
    v_local := public.app_now() at time zone v_group.timezone;
    continue when extract(month from v_local) <> 1
               or (extract(day from v_local) = 1 and extract(hour from v_local) < 9);
    v_year := extract(year from v_local)::int - 1;
    continue when public.recap_data(v_group.id, v_year) is null;
    continue when exists (select 1 from public.notifications
                           where group_id = v_group.id and dedupe_key = 'recap:' || v_group.id || ':' || v_year);

    perform public.notify_group(v_group.id, 'recap_available',
      'Your ' || v_year || ' recap is ready',
      'A look back at what ' || v_group.name || ' did together.',
      '/g/' || v_group.id || '/recap/' || v_year, 'recap:' || v_group.id || ':' || v_year);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- The job runner gains this step.
create or replace function public.job_step_list()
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
    'send_due_reminders',
    'announce_recaps'              -- last year's recap, in January
  ];
$$;

revoke execute on function public.recap_data(uuid, int) from public, anon, authenticated;
revoke execute on function public.announce_recaps(uuid) from public, anon, authenticated;
revoke execute on function public.group_recap(uuid, int) from public, anon;
revoke execute on function public.recap_years(uuid) from public, anon;
grant execute on function public.group_recap(uuid, int) to authenticated;
grant execute on function public.recap_years(uuid) to authenticated;
