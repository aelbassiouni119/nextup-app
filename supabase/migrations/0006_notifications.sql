-- In-app notifications. Push delivery to phones arrives in a later phase and reads this table.
--
-- `dedupe_key` makes sending safe to repeat: the scheduled job can run as often as it likes
-- and each person still gets each notification once.

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  kind       text not null,
  title      text not null,
  body       text not null default '',
  -- An in-app path such as /g/<group>/week.
  link       text not null,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  unique (user_id, dedupe_key)
);

create index notifications_inbox_idx on public.notifications (user_id, created_at desc);

create function public.notify(
  p_user uuid, p_group uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text
)
returns void
language sql security definer
set search_path = public, extensions
as $$
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  values (p_user, p_group, p_kind, p_title, coalesce(p_body, ''), p_link, p_dedupe, public.app_now())
  on conflict (user_id, dedupe_key) do nothing;
$$;

create function public.notify_group(
  p_group uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text, p_except uuid default null
)
returns void
language sql security definer
set search_path = public, extensions
as $$
  insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key, created_at)
  select m.user_id, p_group, p_kind, p_title, coalesce(p_body, ''), p_link, p_dedupe, public.app_now()
    from public.group_members m
   where m.group_id = p_group and m.user_id is distinct from p_except
  on conflict (user_id, dedupe_key) do nothing;
$$;

-- Marks the caller's notifications as read: the given ones, or all of them when p_ids is null.
create function public.mark_notifications_read(p_ids uuid[] default null)
returns int
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_count int;
begin
  update public.notifications
     set read_at = public.app_now()
   where user_id = auth.uid()
     and read_at is null
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant all on public.notifications to service_role;

alter table public.notifications enable row level security;

create policy "notifications: each person sees their own"
  on public.notifications for select to authenticated
  using (user_id = auth.uid());

revoke execute on function public.notify(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.notify_group(uuid, text, text, text, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
