-- Photos, the shared hidden gallery, and passkeys.
--
-- Where things live:
--   * Files are in two private storage buckets. `media` holds normal photos, `vault` hidden ones.
--   * `media_assets` has one row per photo. A hidden row is only readable while the reader
--     holds a live unlock session, created by the server after a passkey check.
--   * Clients never write files or rows directly. Uploads, moves and deletes go through the
--     server, which uses the service role after checking what the caller may do.

create table public.media_assets (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references public.groups (id) on delete cascade,
  event_id      uuid references public.events (id) on delete set null,
  uploader_id   uuid references public.profiles (id) on delete set null,
  hidden        boolean not null default false,
  -- Which bucket the files are in right now. Follows `hidden` once a move has completed.
  bucket        text not null default 'media' check (bucket in ('media', 'vault')),
  path_original text,
  path_display  text,
  path_thumb    text,
  width         int,
  height        int,
  size_bytes    int,
  caption       text check (char_length(caption) <= 280),
  -- Set while the files are being moved or deleted, so two such operations never overlap.
  move_lock_until timestamptz,
  created_at    timestamptz not null default now()
);

-- Whether this person has ever had a passkey. Once true, removing every passkey does not
-- bring back the easier "first device" rule.
alter table public.profiles add column vault_ever_enrolled boolean not null default false;

create index media_assets_group_idx on public.media_assets (group_id, created_at desc);
create index media_assets_event_idx on public.media_assets (event_id);

create table public.media_reports (
  id          uuid primary key default gen_random_uuid(),
  asset_id    uuid not null references public.media_assets (id) on delete cascade,
  group_id    uuid not null references public.groups (id) on delete cascade,
  reporter_id uuid references public.profiles (id) on delete set null,
  reason      text not null check (char_length(reason) between 1 and 280),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

-- A passkey belongs to a person (not to a group) and lives on one of their devices.
create table public.vault_credentials (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  credential_id text not null unique,
  public_key    text not null,
  counter       bigint not null default 0,
  transports    text[],
  device_name   text,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);

-- A request to add a passkey on another device. Usable after 24 hours, or at once when
-- approved from a device that already has one.
create table public.vault_enrolments (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'used', 'cancelled')),
  created_at   timestamptz not null default now(),
  available_at timestamptz not null,
  decided_at   timestamptz
);

-- "This person, on this signed-in device, may see this group's hidden photos until expires_at."
-- `session_id` is the id of the sign-in session that did the passkey check. Unlocking on one
-- phone therefore does not unlock another device that is signed in to the same account.
create table public.vault_unlock_sessions (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  session_id text not null,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (user_id, group_id, session_id)
);

-- One-time challenges for passkey ceremonies. Server only.
create table public.webauthn_challenges (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('register', 'unlock')),
  challenge  text not null,
  group_id   uuid references public.groups (id) on delete cascade,
  expires_at timestamptz not null
);

-- ---------------------------------------------------------------------------
-- Access rules
-- ---------------------------------------------------------------------------

create function public.vault_unlocked(p_group uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.vault_unlock_sessions
    where user_id = auth.uid() and group_id = p_group
      and session_id = (auth.jwt() ->> 'session_id')
      and expires_at > public.app_now()
  );
$$;

revoke all on public.media_assets, public.media_reports, public.vault_credentials, public.vault_enrolments,
              public.vault_unlock_sessions, public.webauthn_challenges
  from anon, authenticated;

grant select on public.media_assets, public.media_reports, public.vault_enrolments, public.vault_unlock_sessions
  to authenticated;
-- Key material stays on the server: clients may read only these columns of their passkeys.
grant select (id, user_id, device_name, created_at, last_used_at) on public.vault_credentials to authenticated;

grant all on public.media_assets, public.media_reports, public.vault_credentials, public.vault_enrolments,
             public.vault_unlock_sessions, public.webauthn_challenges
  to service_role;

alter table public.media_assets          enable row level security;
alter table public.media_reports         enable row level security;
alter table public.vault_credentials     enable row level security;
alter table public.vault_enrolments      enable row level security;
alter table public.vault_unlock_sessions enable row level security;
alter table public.webauthn_challenges   enable row level security;

-- The one rule everything else relies on: a hidden photo does not exist for anyone who has
-- not unlocked this group's hidden gallery, however they ask.
create policy "media_assets: members; hidden only while unlocked"
  on public.media_assets for select to authenticated
  using (public.is_member(group_id) and (not hidden or public.vault_unlocked(group_id)));

-- Admins see a report only while they can see the photo it is about: a report on a hidden
-- photo must not tell a locked-out admin that the photo exists.
create policy "media_reports: the reporter, and admins who can see the photo"
  on public.media_reports for select to authenticated
  using (
    reporter_id = auth.uid()
    or (public.has_role(group_id, 'owner', 'admin')
        and exists (select 1 from public.media_assets m where m.id = asset_id))
  );

create policy "vault_credentials: own" on public.vault_credentials for select to authenticated
  using (user_id = auth.uid());
create policy "vault_enrolments: own" on public.vault_enrolments for select to authenticated
  using (user_id = auth.uid());
create policy "vault_unlock_sessions: own" on public.vault_unlock_sessions for select to authenticated
  using (user_id = auth.uid());
-- webauthn_challenges: no policy. Only the server reads and writes it.

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800), ('vault', 'vault', false, 52428800)
on conflict (id) do nothing;

-- Normal photos: a member may read files under their group's folder (<group_id>/...).
create policy "media: readable by group members"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_member(((storage.foldername(name))[1])::uuid)
  );
-- `vault`: no policy at all. Hidden files are only ever reached through short-lived links the
-- server creates after checking the unlock session.

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- The photo, if the caller may see it (member, and unlocked when it is hidden).
create function public.visible_asset(p_asset uuid)
returns public.media_assets
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_asset public.media_assets%rowtype;
begin
  select * into v_asset from public.media_assets where id = p_asset;
  if not found
     or not public.is_member(v_asset.group_id)
     or (v_asset.hidden and not public.vault_unlocked(v_asset.group_id)) then
    -- The same answer whether it is hidden or does not exist.
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return v_asset;
end;
$$;

create function public.update_media(p_asset uuid, p_caption text, p_event uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_asset public.media_assets%rowtype := public.visible_asset(p_asset);
begin
  if v_asset.uploader_id is distinct from auth.uid()
     and not public.has_role(v_asset.group_id, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if char_length(coalesce(p_caption, '')) > 280 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if p_event is not null
     and not exists (select 1 from public.events where id = p_event and group_id = v_asset.group_id) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  update public.media_assets
     set caption = nullif(trim(p_caption), ''), event_id = p_event
   where id = p_asset;
end;
$$;

create function public.report_media(p_asset uuid, p_reason text)
returns uuid
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_asset  public.media_assets%rowtype := public.visible_asset(p_asset);
  v_report uuid;
  v_name   text;
begin
  if p_reason is null or char_length(trim(p_reason)) not between 1 and 280 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  insert into public.media_reports (asset_id, group_id, reporter_id, reason)
  values (p_asset, v_asset.group_id, auth.uid(), trim(p_reason))
  returning id into v_report;

  select display_name into v_name from public.profiles where id = auth.uid();
  -- Told to the people who can act on it. The text says nothing about the photo itself.
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select m.user_id, v_asset.group_id, 'photo_reported',
         v_name || ' asked for a photo to be removed',
         'Open the group''s photos to review it.',
         '/g/' || v_asset.group_id || '/group/reports', 'report:' || v_report, public.app_now()
    from public.group_members m
   where m.group_id = v_asset.group_id and m.role in ('owner', 'admin')
  on conflict (user_id, dedupe_key) do nothing;

  return v_report;
end;
$$;

-- An owner or admin marks a removal request as dealt with (after deleting the photo or deciding to keep it).
create function public.resolve_media_report(p_report uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_group uuid;
begin
  select group_id into v_group from public.media_reports where id = p_report;
  if v_group is null or not public.has_role(v_group, 'owner', 'admin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  update public.media_reports set resolved_at = public.app_now() where id = p_report and resolved_at is null;
end;
$$;

-- Claims a photo for a move or delete. False when another one is already running.
create function public.claim_media_move(p_asset uuid)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  update public.media_assets
     set move_lock_until = now() + interval '2 minutes'
   where id = p_asset and (move_lock_until is null or move_lock_until < now());
  return found;
end;
$$;

create function public.release_media_move(p_asset uuid)
returns void
language sql security definer
set search_path = public, extensions
as $$
  update public.media_assets set move_lock_until = null where id = p_asset;
$$;

create function public.lock_vault(p_group uuid)
returns void
language sql security definer
set search_path = public, extensions
as $$
  delete from public.vault_unlock_sessions
   where user_id = auth.uid() and group_id = p_group and session_id = (auth.jwt() ->> 'session_id');
$$;

-- The memory timeline: finished activities, newest first. Runs with the caller's own rights,
-- so photo counts and covers only ever include photos the caller is allowed to see.
create function public.group_memories(p_group uuid)
returns table (
  event_id     uuid,
  title        text,
  description  text,
  starts_at    timestamptz,
  location     text,
  organizer_id uuid,
  attended     int,
  photo_count  int,
  cover_path   text
)
language sql stable security invoker
set search_path = public, extensions
as $$
  select e.id, e.title, e.description, e.starts_at, e.location, e.organizer_id,
         (select count(*)::int from public.event_attendees a where a.event_id = e.id and a.status = 'attended'),
         (select count(*)::int from public.media_assets m where m.event_id = e.id),
         (select m.path_thumb from public.media_assets m
           where m.event_id = e.id and not m.hidden order by m.created_at limit 1)
    from public.events e
   where e.group_id = p_group and e.status = 'completed'
   order by e.starts_at desc;
$$;

revoke execute on function public.vault_unlocked(uuid) from public, anon;
revoke execute on function public.visible_asset(uuid) from public, anon, authenticated;
revoke execute on function public.claim_media_move(uuid) from public, anon, authenticated;
revoke execute on function public.release_media_move(uuid) from public, anon, authenticated;
grant execute on function public.claim_media_move(uuid) to service_role;
grant execute on function public.release_media_move(uuid) to service_role;
revoke execute on function public.resolve_media_report(uuid) from public, anon;
grant execute on function public.resolve_media_report(uuid) to authenticated;
revoke execute on function public.update_media(uuid, text, uuid) from public, anon;
revoke execute on function public.report_media(uuid, text) from public, anon;
revoke execute on function public.lock_vault(uuid) from public, anon;
revoke execute on function public.group_memories(uuid) from public, anon;
grant execute on function public.vault_unlocked(uuid) to authenticated, service_role;
grant execute on function public.update_media(uuid, text, uuid) to authenticated;
grant execute on function public.report_media(uuid, text) to authenticated;
grant execute on function public.lock_vault(uuid) to authenticated;
grant execute on function public.group_memories(uuid) to authenticated;
