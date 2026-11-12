-- Push notifications.
--
-- Every notification is already a row (the in-app list). Push is an outbox on top of that:
-- a delivery endpoint in the app claims rows that have not been pushed yet and sends them to
-- the person's devices. The in-app row is never affected by push settings.

create table public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  -- The address the browser's push service gave this device. One row per device.
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  device_label    text,
  created_at      timestamptz not null default now(),
  last_success_at timestamptz
);

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

create table public.notification_preferences (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  push_enabled boolean not null default true,
  quiet_start  time,
  quiet_end    time,
  timezone     text not null default 'Europe/Zurich',
  muted_kinds  text[] not null default '{}'
);

alter table public.notifications
  add column pushed_at       timestamptz,
  add column push_claimed_at timestamptz,
  add column push_attempts   int not null default 0,
  -- Set while the person is in their quiet hours: not offered again before this time.
  add column push_hold_until timestamptz;

create index notifications_push_outbox_idx on public.notifications (created_at) where pushed_at is null;

-- Where the every-minute job should knock to trigger delivery. Server only.
create table public.job_config (
  key   text primary key,
  value text not null
);

-- ---------------------------------------------------------------------------
-- What a person manages themself
-- ---------------------------------------------------------------------------

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;
  -- The server will send requests to this address, so it must be one of the browsers' push
  -- services and nothing else (never an address a member made up). Keys must have the size
  -- real browser keys have: 65 and 16 bytes, base64url.
  if p_endpoint is null or char_length(p_endpoint) > 1000
     or p_endpoint !~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/[^\s]*$'
     or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{86,88}=?$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22,24}=?=?$' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- One device, one owner: whoever is signed in on the device now gets its notifications.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(nullif(trim(p_label), ''), 60))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device_label = excluded.device_label;

  insert into public.notification_preferences (user_id) values (auth.uid()) on conflict do nothing;

  -- Ten devices are plenty for one person; the oldest makes room.
  delete from public.push_subscriptions
   where user_id = auth.uid()
     and id not in (select id from public.push_subscriptions
                     where user_id = auth.uid() order by created_at desc, id desc limit 10);
end;
$$;

create function public.delete_push_subscription(p_endpoint text)
returns void
language sql security definer
set search_path = public, extensions
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Saves the caller's notification settings. Only the keys that are sent are changed.
create function public.save_notification_preferences(p_fields jsonb)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_start time;
  v_end   time;
  v_muted text[];
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'unauthenticated';
  end if;

  begin
    v_start := nullif(p_fields ->> 'quiet_start', '')::time;
    v_end   := nullif(p_fields ->> 'quiet_end', '')::time;
    if p_fields ? 'muted_kinds' then
      select coalesce(array_agg(kind), '{}') into v_muted from jsonb_array_elements_text(p_fields -> 'muted_kinds') as kind;
    end if;
    if p_fields ? 'push_enabled' and jsonb_typeof(p_fields -> 'push_enabled') <> 'boolean' then
      raise exception 'not a boolean';
    end if;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  if coalesce(array_length(v_muted, 1), 0) > 40
     or exists (select 1 from unnest(v_muted) as kind where char_length(kind) > 40) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if p_fields ? 'timezone'
     and not exists (select 1 from pg_timezone_names where name = p_fields ->> 'timezone') then
    raise exception using errcode = 'P0001', message = 'invalid_timezone';
  end if;

  insert into public.notification_preferences (user_id) values (auth.uid()) on conflict do nothing;

  update public.notification_preferences set
    push_enabled = case when p_fields ? 'push_enabled' then (p_fields ->> 'push_enabled')::boolean else push_enabled end,
    quiet_start  = case when p_fields ? 'quiet_start'  then v_start else quiet_start end,
    quiet_end    = case when p_fields ? 'quiet_end'    then v_end   else quiet_end end,
    timezone     = case when p_fields ? 'timezone'     then p_fields ->> 'timezone' else timezone end,
    muted_kinds  = case when p_fields ? 'muted_kinds'  then v_muted else muted_kinds end
  where user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- The outbox
-- ---------------------------------------------------------------------------

-- Takes a batch of notifications that still need pushing and marks them as being worked on,
-- so that two deliveries running at once never take the same row. A row is offered at most
-- three times, and only while it is less than 12 hours old: a push that late is noise.
create function public.claim_push_batch(p_limit int default 100)
returns table (
  notification_id uuid, user_id uuid, kind text, title text, body text, link text, dedupe_key text, created_at timestamptz
)
language sql security definer
set search_path = public, extensions
as $$
  with picked as (
    select n.id
      from public.notifications n
     where n.pushed_at is null
       and n.push_attempts < 3
       and n.created_at > public.app_now() - interval '12 hours'
       and (n.push_claimed_at is null or n.push_claimed_at < public.app_now() - interval '5 minutes')
       and (n.push_hold_until is null or n.push_hold_until <= public.app_now())
     order by n.created_at
     limit p_limit
       for update skip locked
  )
  update public.notifications n
     set push_claimed_at = public.app_now(), push_attempts = n.push_attempts + 1
    from picked
   where n.id = picked.id
  returning n.id, n.user_id, n.kind, n.title, n.body, n.link, n.dedupe_key, n.created_at;
$$;

-- Whether the delivery endpoint has anything to do right now: a notification to push, or a
-- photo whose move to or from the hidden gallery was interrupted and needs finishing.
create function public.delivery_wanted()
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select exists (select 1 from public.notifications
                  where pushed_at is null and push_attempts < 3
                    and created_at > public.app_now() - interval '12 hours'
                    and (push_hold_until is null or push_hold_until <= public.app_now()))
      or exists (select 1 from public.media_assets
                  where (hidden and bucket = 'media') or (not hidden and bucket = 'vault'));
$$;

-- Knocks on the app's delivery endpoint, if one is configured. Called every minute.
create function public.trigger_push_delivery()
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_url    text;
  v_secret text;
begin
  select value into v_url from public.job_config where key = 'push_webhook_url';
  select value into v_secret from public.job_config where key = 'push_webhook_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  -- Nothing waiting: do not make a request at all.
  if not public.delivery_wanted() then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-job-secret', v_secret),
    body := '{}'::jsonb
  );
end;
$$;

create extension if not exists pg_net;
select cron.schedule('next-up-push', '* * * * *', 'select public.trigger_push_delivery()');

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------

revoke all on public.push_subscriptions, public.notification_preferences, public.job_config from anon, authenticated;
-- Key material stays on the server: a person may see which devices they have, nothing more.
grant select (id, user_id, device_label, created_at, last_success_at) on public.push_subscriptions to authenticated;
grant select on public.notification_preferences to authenticated;
grant all on public.push_subscriptions, public.notification_preferences, public.job_config to service_role;

alter table public.push_subscriptions       enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.job_config               enable row level security;

create policy "push_subscriptions: own" on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());
create policy "notification_preferences: own" on public.notification_preferences for select to authenticated
  using (user_id = auth.uid());
-- job_config: no policy. Server only.

revoke execute on function public.claim_push_batch(int) from public, anon, authenticated;
revoke execute on function public.trigger_push_delivery() from public, anon, authenticated;
grant execute on function public.claim_push_batch(int) to service_role;

revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke execute on function public.delete_push_subscription(text) from public, anon;
revoke execute on function public.save_notification_preferences(jsonb) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.save_notification_preferences(jsonb) to authenticated;

-- Gives a claimed notification back to the outbox without counting the attempt.
-- With `p_hold_minutes` it is also set aside for that long (the person is in their quiet
-- hours), so that held notifications do not crowd out everyone else's.
create function public.release_push_claim(p_notification uuid, p_hold_minutes int default 0)
returns void
language sql security definer
set search_path = public, extensions
as $$
  update public.notifications
     set push_claimed_at = null,
         push_attempts = greatest(push_attempts - 1, 0),
         push_hold_until = case when p_hold_minutes > 0
                                then public.app_now() + make_interval(mins => p_hold_minutes) end
   where id = p_notification and pushed_at is null;
$$;

revoke execute on function public.release_push_claim(uuid, int) from public, anon, authenticated;
grant execute on function public.release_push_claim(uuid, int) to service_role;
revoke execute on function public.delivery_wanted() from public, anon, authenticated;
grant execute on function public.delivery_wanted() to service_role;
