-- M4a: chiamate tra anziano e familiari.
-- Audio e video vanno da un dispositivo all'altro: qui restano solo persone, data, durata ed esito.
-- Il consenso è separato da quello delle camere e vale solo se dato dall'anziano attualmente collegato.

create type public.call_state as enum ('ringing', 'active', 'ended');
create type public.call_end as enum ('hangup', 'declined', 'missed', 'cancelled', 'lost', 'time_limit', 'revoked');

alter table public.households add column call_days int not null default 30 check (call_days in (7, 30));

create table public.call_consents (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  granted boolean not null,
  decided_by uuid references auth.users on delete set null,
  text_version text not null,
  created_at timestamptz not null default now()
);
create index on public.call_consents (household_id, id desc);

create table public.call_access (
  household_id uuid not null,
  user_id uuid primary key,
  granted_by uuid not null references auth.users on delete cascade,
  foreign key (household_id, user_id) references public.household_members (household_id, user_id) on delete cascade
);
create index on public.call_access (household_id);
create index on public.call_access (granted_by);

create table public.calls (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  caller_id uuid not null,
  callee_id uuid not null check (callee_id <> caller_id),
  state public.call_state not null default 'ringing',
  ended_reason public.call_end,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  seen_at timestamptz not null default now(),   -- ultimo segnale di uno dei due dispositivi
  ended_at timestamptz,
  expires_at timestamptz not null,
  push_claimed_at timestamptz,
  check ((state = 'ended') = (ended_at is not null)),
  check ((state = 'ended') = (ended_reason is not null)),
  foreign key (household_id, caller_id) references public.household_members (household_id, user_id) on delete cascade,
  foreign key (household_id, callee_id) references public.household_members (household_id, user_id) on delete cascade
);
create index on public.calls (household_id, created_at desc);
create index on public.calls (caller_id);
create index on public.calls (callee_id);
create index on public.calls (expires_at);
-- Una sola chiamata viva per casa: l'anziano è sempre uno dei due.
create unique index one_live_call on public.calls (household_id) where state <> 'ended';

-- ---------- Supporto ----------

create function private.can_call(p_household uuid, p_family uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.granted and e.user_id = c.decided_by
        and exists (select 1 from public.call_access a
          where a.household_id = p_household and a.user_id = p_family and a.granted_by = e.user_id)
      from public.call_consents c
      join public.household_members e on e.household_id = c.household_id and e.role = 'elder'
      where c.household_id = p_household order by c.id desc limit 1), false)
$$;

-- Chiude le chiamate senza risposta (45 secondi), troppo lunghe (30 minuti) o abbandonate da entrambi.
create function private.close_stale_calls(p_household uuid default null) returns void
language sql security definer set search_path = '' as $$
  update public.calls set state = 'ended', ended_at = now(), ended_reason = case
      when state = 'ringing' then 'missed'
      when answered_at <= now() - interval '30 minutes' then 'time_limit' else 'lost' end::public.call_end
    where (p_household is null or household_id = p_household) and (
      (state = 'ringing' and created_at <= now() - interval '45 seconds')
      or (state = 'active' and (answered_at <= now() - interval '30 minutes' or seen_at <= now() - interval '90 seconds')))
$$;

-- Avviso vuoto ai due interessati: "ricontrolla la chiamata". I dettagli li chiedono con i propri permessi.
create function private.nudge_call() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'call', 'user:' || new.caller_id, true);
  perform realtime.send('{}'::jsonb, 'call', 'user:' || new.callee_id, true);
  return null;
end $$;
create trigger nudge_call after insert or update of state on public.calls
  for each row execute function private.nudge_call();

-- Il canale tecnico della chiamata è aperto solo ai due partecipanti e solo finché è viva.
create function private.in_call(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.calls
    where 'call:' || id = p_topic and state <> 'ended' and auth.uid() in (caller_id, callee_id))
$$;
create policy "avvisi personali" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'user:' || (select auth.uid()));
create policy "partecipanti leggono" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select private.in_call((select realtime.topic()))));
create policy "partecipanti scrivono" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and (select private.in_call((select realtime.topic()))));

-- ---------- Scelte dell'anziano ----------

create function public.set_call_consent(p_granted boolean, p_text_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  insert into public.call_consents (household_id, granted, decided_by, text_version)
    values (v_household, p_granted, auth.uid(), p_text_version);
  if not p_granted then
    update public.calls set state = 'ended', ended_at = now(), ended_reason = 'revoked'
      where household_id = v_household and state <> 'ended';
  end if;
end $$;

create function public.set_call_access(p_user uuid, p_allowed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.call_access where household_id = v_household and user_id = p_user;
  if not p_allowed then
    update public.calls set state = 'ended', ended_at = now(), ended_reason = 'revoked'
      where household_id = v_household and state <> 'ended' and p_user in (caller_id, callee_id);
    return;
  end if;
  if not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_user and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.call_access (household_id, user_id, granted_by) values (v_household, p_user, auth.uid());
end $$;

create function public.set_call_days(p_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.households set call_days = p_days where id = v_household;
  update public.calls set expires_at = least(expires_at, created_at + make_interval(days => p_days)) where household_id = v_household;
  delete from public.calls where household_id = v_household and state = 'ended' and expires_at <= now();
end $$;

create function public.delete_calls()
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.calls where household_id = v_household and state = 'ended';
end $$;

-- ---------- Chiamate ----------

-- L'anziano vede tutto; un familiare solo se può chiamare e le proprie chiamate.
create function public.call_board()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder', 'family'); v_elder boolean := private.my_role() = 'elder';
begin
  return jsonb_build_object(
    'consent', coalesce((select c.granted and c.decided_by = (select user_id from public.household_members
        where household_id = v_household and role = 'elder')
      from public.call_consents c where c.household_id = v_household order by c.id desc limit 1), false),
    'days', (select call_days from public.households where id = v_household),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.display_name, 'allowed',
          private.can_call(v_household, case when v_elder then m.user_id else auth.uid() end),
          'chosen', v_elder and exists (select 1 from public.call_access a where a.user_id = m.user_id and a.granted_by = auth.uid())) order by m.created_at), '[]')
      from public.household_members m where m.household_id = v_household
        and m.role = case when v_elder then 'family' else 'elder' end::public.member_role),
    'calls', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      select c.id, m.display_name as name, c.caller_id = auth.uid() as outgoing, c.created_at, c.ended_reason as reason,
          extract(epoch from c.ended_at - c.answered_at)::int as seconds
        from public.calls c
        join public.household_members m on m.user_id = case when c.caller_id = auth.uid() then c.callee_id else c.caller_id end
        where c.household_id = v_household and c.state = 'ended' and c.expires_at > now() and auth.uid() in (c.caller_id, c.callee_id)
        order by c.created_at desc limit 10) x));
end $$;

create function public.start_call(p_callee uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder', 'family'); v_elder boolean := private.my_role() = 'elder'; v_id uuid;
begin
  perform 1 from public.households where id = v_household for update;
  if not exists (select 1 from public.household_members where household_id = v_household and user_id = p_callee
        and role = case when v_elder then 'family' else 'elder' end::public.member_role)
      or not private.can_call(v_household, case when v_elder then p_callee else auth.uid() end) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.close_stale_calls(v_household);
  -- Chi avvia una nuova chiamata non è più in quella avviata prima (es. pagina ricaricata).
  update public.calls set state = 'ended', ended_at = now(),
      ended_reason = case when state = 'ringing' then 'cancelled' else 'lost' end::public.call_end
    where household_id = v_household and state <> 'ended' and (caller_id = auth.uid() or (callee_id = auth.uid() and state = 'active'));
  if exists (select 1 from public.calls where household_id = v_household and state <> 'ended') then raise exception 'busy'; end if;
  if (select count(*) from public.calls where caller_id = auth.uid() and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too_many_calls';
  end if;
  insert into public.calls (household_id, caller_id, callee_id, expires_at)
    select v_household, auth.uid(), p_callee, now() + make_interval(days => call_days) from public.households where id = v_household
    returning id into v_id;
  return v_id;
end $$;

create function public.answer_call(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder', 'family');
begin
  update public.calls set state = 'active', answered_at = now(), seen_at = now()
    where id = p_id and household_id = v_household and callee_id = auth.uid() and state = 'ringing'
      and created_at > now() - interval '45 seconds';
  if not found then raise exception 'call_ended'; end if;
end $$;

create function public.end_call(p_id uuid, p_lost boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('elder', 'family');
  update public.calls set state = 'ended', ended_at = now(), ended_reason = case
      when state = 'active' then case when p_lost then 'lost' else 'hangup' end
      when caller_id = auth.uid() then 'cancelled' else 'declined' end::public.call_end
    where id = p_id and auth.uid() in (caller_id, callee_id) and state <> 'ended';
end $$;

-- Senza id: la chiamata in arrivo. Con id: lo stato della propria chiamata, che così risulta ancora seguita.
create function public.my_call(p_id uuid default null)
returns table (id uuid, name text, incoming boolean, state public.call_state, reason public.call_end, seconds int)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder', 'family');
begin
  if p_id is not null then
    perform private.close_stale_calls(v_household);
    update public.calls set seen_at = now() where id = p_id and state = 'active' and auth.uid() in (caller_id, callee_id);
  end if;
  return query select c.id, m.display_name, c.callee_id = auth.uid(), c.state, c.ended_reason,
      extract(epoch from now() - coalesce(c.answered_at, c.created_at))::int
    from public.calls c
    join public.household_members m on m.user_id = case when c.caller_id = auth.uid() then c.callee_id else c.caller_id end
    where c.household_id = v_household and auth.uid() in (c.caller_id, c.callee_id)
      and case when p_id is null then c.callee_id = auth.uid() and c.state = 'ringing' and c.created_at > now() - interval '45 seconds'
        else c.id = p_id end;
end $$;

-- ---------- Funzione server ----------

-- Con l'identità di chi chiama: conferma che partecipa a una chiamata viva e dice se va mandata la notifica (una sola, al familiare).
create function public.claim_call_push(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not private.in_call('call:' || p_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.calls set push_claimed_at = now()
    where id = p_id and caller_id = auth.uid() and private.my_role() = 'elder' and state = 'ringing' and push_claimed_at is null;
  return found;
end $$;

create function public.call_endpoints(p_id uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select s.endpoint from public.push_subscriptions s join public.calls c on c.callee_id = s.user_id where c.id = p_id
$$;

create or replace function private.purge_expired() returns int
language plpgsql security definer set search_path = '' as $$
declare v_total int := 0; v_count int;
begin
  delete from public.events where expires_at <= now();
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.reminder_occurrences where expires_at <= now();
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.call_alerts where expires_at <= now();
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.calls where expires_at <= now() and state = 'ended';
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from private.invites where expires_at < now();
  delete from private.invite_attempts where attempted_at < now() - interval '1 day';
  delete from public.access_log where created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  return v_total;
end $$;
select cron.schedule('close-calls', '* * * * *', 'select private.close_stale_calls()');

-- ---------- Permessi ----------

alter table public.call_consents enable row level security;
alter table public.call_access enable row level security;
alter table public.calls enable row level security;
revoke all on public.call_consents, public.call_access, public.calls from anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_household(), private.my_role(), private.in_call(text) to authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text),
  public.call_alert_endpoints(uuid), public.call_endpoints(uuid) from authenticated;
grant execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text),
  public.call_alert_endpoints(uuid), public.call_endpoints(uuid) to service_role;
