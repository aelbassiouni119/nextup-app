-- The ideas bank: things the group might do someday, saved by anyone at any time, so that
-- whoever organizes next does not start from a blank page. Saving an idea starts nothing:
-- no vote, no notification.
--
-- Also adds an optional category to proposals and events (used by ideas and the yearly recap).

create function public.is_activity_category(p_category text)
returns boolean
language sql immutable
as $$
  select p_category is null
      or p_category in ('food', 'sports', 'outdoors', 'games', 'culture', 'trip', 'party', 'other');
$$;

alter table public.activity_proposals add column category text check (public.is_activity_category(category));
alter table public.events             add column category text check (public.is_activity_category(category));

create table public.activity_ideas (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.groups (id) on delete cascade,
  author_id       uuid references public.profiles (id) on delete set null,
  title           text not null check (char_length(title) between 1 and 80),
  description     text check (char_length(description) <= 1000),
  link            text check (char_length(link) <= 500),
  location        text check (char_length(location) <= 200),
  cost_per_person numeric(10, 2) check (cost_per_person between 0 and 100000),
  currency        text check (currency ~ '^[A-Z]{3}$'),
  category        text check (public.is_activity_category(category)),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index activity_ideas_group_idx on public.activity_ideas (group_id, created_at desc);

create table public.idea_favorites (
  idea_id    uuid not null references public.activity_ideas (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Ideas
-- ---------------------------------------------------------------------------

create function public.save_idea(p_group uuid, p_idea uuid, p_fields jsonb)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_idea  public.activity_ideas%rowtype;
  v_cost  numeric;
  v_title text := trim(coalesce(p_fields ->> 'title', ''));
  v_id    uuid;
begin
  if not public.is_member(p_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  if p_idea is not null then
    select * into v_idea from public.activity_ideas where id = p_idea and group_id = p_group;
    if not found then
      raise exception using errcode = 'P0001', message = 'not_found';
    end if;
    if v_idea.author_id is distinct from auth.uid() and not public.has_role(p_group, 'owner', 'admin') then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;

  begin
    v_cost := nullif(p_fields ->> 'cost_per_person', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  if char_length(v_title) not between 1 and 80
     or char_length(coalesce(p_fields ->> 'description', '')) > 1000
     or char_length(coalesce(p_fields ->> 'location', '')) > 200
     or not public.is_http_url(nullif(p_fields ->> 'link', ''))
     or v_cost not between 0 and 100000
     or coalesce(nullif(p_fields ->> 'currency', ''), 'CHF') !~ '^[A-Z]{3}$'
     or not public.is_activity_category(nullif(p_fields ->> 'category', '')) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  if p_idea is null then
    if not public.check_rate_limit('idea:' || auth.uid(), 30, 86400) then
      raise exception using errcode = 'P0001', message = 'rate_limited';
    end if;
    insert into public.activity_ideas (group_id, author_id, title) values (p_group, auth.uid(), v_title)
    returning id into v_id;
  else
    v_id := p_idea;
  end if;

  update public.activity_ideas
     set title           = v_title,
         description     = nullif(trim(p_fields ->> 'description'), ''),
         link            = nullif(trim(p_fields ->> 'link'), ''),
         location        = nullif(trim(p_fields ->> 'location'), ''),
         cost_per_person = v_cost,
         currency        = coalesce(nullif(p_fields ->> 'currency', ''), (select currency from public.groups where id = p_group)),
         category        = nullif(p_fields ->> 'category', ''),
         updated_at      = public.app_now()
   where id = v_id;

  return v_id;
end;
$$;

create function public.delete_idea(p_idea uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_idea public.activity_ideas%rowtype;
begin
  select * into v_idea from public.activity_ideas where id = p_idea;
  if not found or not public.is_member(v_idea.group_id)
     or (v_idea.author_id is distinct from auth.uid() and not public.has_role(v_idea.group_id, 'owner', 'admin')) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  delete from public.activity_ideas where id = p_idea;
end;
$$;

-- Marks or unmarks an idea as a favorite of the caller. Returns the new state.
create function public.toggle_idea_favorite(p_idea uuid)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group uuid;
begin
  select group_id into v_group from public.activity_ideas where id = p_idea;
  if v_group is null or not public.is_member(v_group) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  delete from public.idea_favorites where idea_id = p_idea and user_id = auth.uid();
  if found then
    return false;
  end if;
  insert into public.idea_favorites (idea_id, user_id) values (p_idea, auth.uid());
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Category on proposals and events
-- ---------------------------------------------------------------------------

-- The existing draft function keeps doing its job; this wrapper adds the category.
alter function public.save_proposal_draft(uuid, jsonb) rename to save_proposal_draft_core;
revoke execute on function public.save_proposal_draft_core(uuid, jsonb) from public, anon, authenticated;

create function public.save_proposal_draft(p_round uuid, p_fields jsonb)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_draft uuid;
begin
  if not public.is_activity_category(nullif(p_fields ->> 'category', '')) then
    -- Who may edit the draft is still decided first, by the core function.
    perform public.round_for_organizer(p_round);
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  v_draft := public.save_proposal_draft_core(p_round, p_fields);
  update public.activity_proposals set category = nullif(p_fields ->> 'category', '') where id = v_draft;
  return v_draft;
end;
$$;

-- An event takes its category from the proposal it came from.
create function public.copy_event_category()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  new.category := (select category from public.activity_proposals where id = new.proposal_id);
  return new;
end;
$$;

create trigger event_takes_proposal_category
  before insert on public.events
  for each row execute function public.copy_event_category();

-- Fills this week's draft from an idea. The idea stays in the bank; a date the organizer
-- already picked is kept, because ideas have no date.
create function public.use_idea(p_idea uuid, p_round uuid)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_round public.weekly_rounds%rowtype := public.round_for_organizer(p_round);
  v_idea  public.activity_ideas%rowtype;
  v_draft public.activity_proposals%rowtype;
begin
  select * into v_idea from public.activity_ideas where id = p_idea and group_id = v_round.group_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  select * into v_draft from public.activity_proposals
   where round_id = p_round and author_id = auth.uid() and status = 'draft';

  return public.save_proposal_draft(p_round, jsonb_build_object(
    'title', v_idea.title,
    'description', v_idea.description,
    'location', v_idea.location,
    'event_url', v_idea.link,
    'cost_per_person', v_idea.cost_per_person,
    'currency', v_idea.currency,
    'category', v_idea.category,
    'starts_at', v_draft.starts_at,
    'ends_at', v_draft.ends_at,
    'map_url', v_draft.map_url,
    'notes', v_draft.notes
  ));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.activity_ideas, public.idea_favorites from anon, authenticated;
grant select on public.activity_ideas, public.idea_favorites to authenticated;
grant all on public.activity_ideas, public.idea_favorites to service_role;

alter table public.activity_ideas enable row level security;
alter table public.idea_favorites enable row level security;

create policy "activity_ideas: visible to members"
  on public.activity_ideas for select to authenticated using (public.is_member(group_id));
-- Everyone's favorites are visible in the group, so an idea can show how many like it.
create policy "idea_favorites: visible to members"
  on public.idea_favorites for select to authenticated
  using (exists (select 1 from public.activity_ideas i where i.id = idea_id and public.is_member(i.group_id)));

revoke execute on function public.is_activity_category(text) from public, anon, authenticated;
revoke execute on function public.copy_event_category() from public, anon, authenticated;
revoke execute on function public.save_idea(uuid, uuid, jsonb) from public, anon;
revoke execute on function public.delete_idea(uuid) from public, anon;
revoke execute on function public.toggle_idea_favorite(uuid) from public, anon;
revoke execute on function public.use_idea(uuid, uuid) from public, anon;
revoke execute on function public.save_proposal_draft(uuid, jsonb) from public, anon;
grant execute on function public.save_idea(uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_idea(uuid) to authenticated;
grant execute on function public.toggle_idea_favorite(uuid) to authenticated;
grant execute on function public.use_idea(uuid, uuid) to authenticated;
grant execute on function public.save_proposal_draft(uuid, jsonb) to authenticated;
