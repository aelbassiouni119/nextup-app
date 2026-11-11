-- Foundation: profiles, groups, memberships, invitations, audit log, rate limits.
--
-- Access model for every table in this file:
--   * Clients may only SELECT, and only rows their group membership allows (RLS).
--   * All changes go through SECURITY DEFINER functions that check the caller themselves.

create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        extensions.citext not null unique,
  display_name text not null check (char_length(display_name) between 1 and 40),
  bio          text check (char_length(bio) <= 160),
  avatar_path  text,
  created_at   timestamptz not null default now()
);

create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  description text check (char_length(description) <= 280),
  cover_path  text,
  timezone    text not null default 'Europe/Zurich',
  currency    text not null default 'CHF' check (currency ~ '^[A-Z]{3}$'),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create table public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  role      text not null check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create unique index one_owner_per_group on public.group_members (group_id) where role = 'owner';
create index group_members_user_idx on public.group_members (user_id);

create table public.group_invitations (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  -- sha256 of the invitation token, hex encoded. The token itself is never stored.
  token_hash text not null unique,
  email      extensions.citext,
  max_uses   int not null default 1 check (max_uses between 1 and 50),
  uses       int not null default 0 check (uses >= 0),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index group_invitations_group_idx on public.group_invitations (group_id);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  group_id   uuid not null references public.groups (id) on delete cascade,
  actor_id   uuid,
  action     text not null,
  target     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_group_idx on public.audit_log (group_id, created_at desc);

create table public.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        int not null default 0,
  primary key (key, window_start)
);

-- ---------------------------------------------------------------------------
-- Membership helpers (SECURITY DEFINER so policies can use them without recursing into RLS)
-- ---------------------------------------------------------------------------

create function public.is_member(p_group uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group and user_id = auth.uid()
  );
$$;

create function public.has_role(p_group uuid, variadic p_roles text[])
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group and user_id = auth.uid() and role = any (p_roles)
  );
$$;

create function public.shares_group(p_user uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select p_user = auth.uid() or exists (
    select 1
    from public.group_members mine
    join public.group_members theirs using (group_id)
    where mine.user_id = auth.uid() and theirs.user_id = p_user
  );
$$;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------

create function public.log_audit(p_group uuid, p_action text, p_target jsonb default '{}'::jsonb)
returns void
language sql security definer
set search_path = public, extensions
as $$
  insert into public.audit_log (group_id, actor_id, action, target)
  values (p_group, auth.uid(), p_action, coalesce(p_target, '{}'::jsonb));
$$;

-- Fixed-window counter. Returns false once `p_key` has been seen more than `p_max` times
-- in the current window. The upsert makes the increment atomic.
create function public.check_rate_limit(p_key text, p_max int, p_window_seconds int)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_window timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count int;
begin
  insert into public.rate_limits (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;

  delete from public.rate_limits where window_start < now() - interval '1 day';

  return v_count <= p_max;
end;
$$;

-- Whether an email address has an account, and whether anyone ever signed in to it.
--   'none'    no account
--   'pending' created when a code was requested, but the code was never used
--   'active'  signed in at least once, which proves the person owns the address
create function public.auth_user_state(p_email text)
returns text
language sql stable security definer
set search_path = public, extensions
as $$
  select coalesce(
    (select case when last_sign_in_at is null then 'pending' else 'active' end
       from auth.users
      where lower(email) = lower(trim(p_email))
      limit 1),
    'none');
$$;

-- Removes accounts nobody ever signed in to. They exist only because a sign-in code was
-- requested for that address; if the code is not used within the hour, the account goes.
create function public.purge_unverified_users()
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_deleted int;
begin
  delete from auth.users u
   where u.last_sign_in_at is null
     and u.created_at < now() - interval '1 hour'
     and not exists (select 1 from public.group_members m where m.user_id = u.id);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Every auth user gets a profile. The display name starts as the part before the @.
create function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(nullif(left(split_part(new.email, '@', 1), 40), ''), 'Friend')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Privileges: clients read through RLS and never write tables directly
-- ---------------------------------------------------------------------------

revoke all on public.profiles, public.groups, public.group_members,
              public.group_invitations, public.audit_log, public.rate_limits
  from anon, authenticated;

grant select on public.profiles, public.groups, public.group_members,
                public.group_invitations, public.audit_log
  to authenticated;

grant all on public.profiles, public.groups, public.group_members,
             public.group_invitations, public.audit_log, public.rate_limits
  to service_role;

-- Functions are executable by PUBLIC unless revoked.
revoke execute on function public.log_audit(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;

revoke execute on function public.auth_user_state(text) from public, anon, authenticated;
revoke execute on function public.purge_unverified_users() from public, anon, authenticated;
grant execute on function public.auth_user_state(text) to service_role;
grant execute on function public.purge_unverified_users() to service_role;

revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.has_role(uuid, text[]) from public, anon;
revoke execute on function public.shares_group(uuid) from public, anon;
grant execute on function public.is_member(uuid) to authenticated, service_role;
grant execute on function public.has_role(uuid, text[]) to authenticated, service_role;
grant execute on function public.shares_group(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles          enable row level security;
alter table public.groups            enable row level security;
alter table public.group_members     enable row level security;
alter table public.group_invitations enable row level security;
alter table public.audit_log         enable row level security;
alter table public.rate_limits       enable row level security;

create policy "profiles: visible to people who share a group"
  on public.profiles for select to authenticated
  using (public.shares_group(id));

create policy "groups: visible to members"
  on public.groups for select to authenticated
  using (public.is_member(id));

create policy "group_members: visible to members"
  on public.group_members for select to authenticated
  using (public.is_member(group_id));

create policy "group_invitations: visible to owner and admins"
  on public.group_invitations for select to authenticated
  using (public.has_role(group_id, 'owner', 'admin'));

create policy "audit_log: visible to members"
  on public.audit_log for select to authenticated
  using (public.is_member(group_id));

-- rate_limits has no policies: only the service role and SECURITY DEFINER functions touch it.
