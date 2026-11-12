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
  add column push_attempts   int not null default 0;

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
  if p_endpoint is null or p_endpoint !~ '^https://[^\s]+$' or char_length(p_endpoint) > 1000
     or coalesce(p_p256dh, '') = '' or char_length(p_p256dh) > 200
     or coalesce(p_auth, '') = '' or char_length(p_auth) > 100 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- One device, one owner: whoever is signed in on the device now gets its notifications.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(nullif(trim(p_label), ''), 60))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device_label = excluded.device_label;

  insert into public.notification_preferences (user_id) values (auth.uid()) on conflict do nothing;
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

  if coalesce(array_length(v_muted, 1), 0) > 40 then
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

-- Knocks on the app's delivery endpoint, if one is configured. Called every minute.
create function public.trigger_push_delivery()
returns void
language plpgsql security definer
set search_path = public, extensions, net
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
  if not exists (select 1 from public.notifications
                  where pushed_at is null and push_attempts < 3
                    and created_at > public.app_now() - interval '12 hours') then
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

-- Gives a claimed notification back to the outbox without counting the attempt
-- (used when the person is in their quiet hours).
create function public.release_push_claim(p_notification uuid)
returns void
language sql security definer
set search_path = public, extensions
as $$
  update public.notifications
     set push_claimed_at = null, push_attempts = greatest(push_attempts - 1, 0)
   where id = p_notification and pushed_at is null;
$$;

revoke execute on function public.release_push_claim(uuid) from public, anon, authenticated;
grant execute on function public.release_push_claim(uuid) to service_role;
