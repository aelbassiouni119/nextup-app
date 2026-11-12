-- Server-side pieces of unlocking the hidden gallery: unlock sessions and one-time
-- passkey challenges. Only the server (service role) may call these.

-- Starts or renews an unlock session after a successful passkey check.
-- A session lasts 5 minutes and slides while it is used, but never beyond 30 minutes from
-- the passkey check that started it.
create function public.open_vault_session(p_user uuid, p_group uuid, p_session text)
returns timestamptz
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_expires timestamptz := public.app_now() + interval '5 minutes';
begin
  -- Sessions that ran out are of no use to anyone; clear this person's while we are here.
  delete from public.vault_unlock_sessions where user_id = p_user and expires_at <= public.app_now();

  insert into public.vault_unlock_sessions (user_id, group_id, session_id, started_at, expires_at)
  values (p_user, p_group, p_session, public.app_now(), v_expires)
  on conflict (user_id, group_id, session_id) do update
    set started_at = public.app_now(), expires_at = excluded.expires_at;
  return v_expires;
end;
$$;

-- Slides a live session. Returns the new expiry, or null when there is nothing live to slide.
create function public.touch_vault_session(p_user uuid, p_group uuid, p_session text)
returns timestamptz
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_expires timestamptz;
begin
  update public.vault_unlock_sessions
     set expires_at = least(public.app_now() + interval '5 minutes', started_at + interval '30 minutes')
   where user_id = p_user and group_id = p_group and session_id = p_session
     and expires_at > public.app_now()
  returning expires_at into v_expires;
  return v_expires;
end;
$$;

-- Remembers the challenge a passkey ceremony must answer. One per person and kind.
create function public.store_webauthn_challenge(p_user uuid, p_kind text, p_challenge text, p_group uuid default null)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  delete from public.webauthn_challenges where user_id = p_user and kind = p_kind;
  insert into public.webauthn_challenges (user_id, kind, challenge, group_id, expires_at)
  values (p_user, p_kind, p_challenge, p_group, public.app_now() + interval '2 minutes');
end;
$$;

-- Hands out the stored challenge exactly once: it is deleted as it is read, and an expired
-- one is deleted without being handed out.
create function public.consume_webauthn_challenge(p_user uuid, p_kind text)
returns table (challenge text, group_id uuid)
language sql security definer
set search_path = public, extensions
as $$
  with taken as (
    delete from public.webauthn_challenges c
     where c.user_id = p_user and c.kind = p_kind
    returning c.challenge, c.group_id, c.expires_at
  )
  select t.challenge, t.group_id from taken t where t.expires_at > public.app_now();
$$;

-- When a particular sign-in session began. "Signed in recently" is judged per device,
-- not by the account's latest sign-in anywhere.
create function public.auth_session_started(p_session text)
returns timestamptz
language sql stable security definer
set search_path = public, extensions
as $$
  select created_at from auth.sessions where id::text = p_session;
$$;

revoke execute on function public.auth_session_started(text) from public, anon, authenticated;
grant execute on function public.auth_session_started(text) to service_role;

revoke execute on function public.open_vault_session(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.touch_vault_session(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.store_webauthn_challenge(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.consume_webauthn_challenge(uuid, text) from public, anon, authenticated;
grant execute on function public.open_vault_session(uuid, uuid, text) to service_role;
grant execute on function public.touch_vault_session(uuid, uuid, text) to service_role;
grant execute on function public.store_webauthn_challenge(uuid, text, text, uuid) to service_role;
grant execute on function public.consume_webauthn_challenge(uuid, text) to service_role;
