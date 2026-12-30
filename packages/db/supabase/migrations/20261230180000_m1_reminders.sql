-- M1: promemoria di farmaci e pasti. Dati sanitari: consenso e permessi propri,
-- distinti da quelli delle camere. Nessuna tabella è leggibile direttamente.

create type public.reminder_kind as enum ('medicine', 'meal');

alter table public.households
  add column timezone text not null default 'Europe/Rome',
  add column reminder_retention_days int not null default 30
    check (reminder_retention_days between 1 and 30);

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  kind public.reminder_kind not null,
  name text not null check (length(trim(name)) between 1 and 80),
  times time[] not null check (cardinality(times) between 1 and 6),
  weekdays smallint[] not null
    check (cardinality(weekdays) between 1 and 7 and weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index on public.reminders (household_id);

-- Una riga per ogni scadenza. Nome e tipo sono copiati: la storia non cambia con le modifiche.
create table public.reminder_occurrences (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  reminder_id uuid references public.reminders on delete set null,
  kind public.reminder_kind not null,
  name text not null,
  due_at timestamptz not null,
  prompt_at timestamptz not null,                 -- quando (ri)proporlo
  deadline timestamptz not null,                  -- oltre, non si invita più a prendere nulla
  snoozes smallint not null default 0 check (snoozes between 0 and 2),
  shown_at timestamptz,
  confirmed_at timestamptz,
  expires_at timestamptz not null,
  unique (reminder_id, due_at),
  check (deadline <= due_at + interval '1 hour')
);
create index on public.reminder_occurrences (household_id, due_at desc);
create index on public.reminder_occurrences (expires_at);

create table public.reminder_consents (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  granted boolean not null,
  decided_by uuid references auth.users on delete set null,
  text_version text not null,
  created_at timestamptz not null default now()
);
create index on public.reminder_consents (household_id, id desc);

create table public.reminder_access (
  household_id uuid not null,
  user_id uuid primary key,
  granted_by uuid not null references auth.users on delete cascade,
  foreign key (household_id, user_id)
    references public.household_members (household_id, user_id) on delete cascade
);
create index on public.reminder_access (household_id);
create index on public.reminder_access (granted_by);

-- Il registro accessi distingue camere e promemoria.
alter table public.access_log add column area text not null default 'camera'
  check (area in ('camera', 'reminders'));
alter table public.access_log alter column camera_role drop not null;
alter table public.access_log add check ((area = 'camera') = (camera_role is not null));

-- ---------- Supporto ----------

-- Data del consenso valido, o null. Vale solo se dato dall'anziano attualmente collegato.
create function private.reminder_consent_since(p_household uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when c.granted and exists (select 1 from public.household_members m
      where m.household_id = p_household and m.role = 'elder' and m.user_id = c.decided_by)
    then c.created_at end
  from public.reminder_consents c where c.household_id = p_household
  order by c.id desc limit 1
$$;

create function private.can_use_reminders(p_household uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case private.my_role()
    when 'elder' then true
    when 'family' then private.reminder_consent_since(p_household) is not null
      and exists (select 1 from public.reminder_access a
        join public.household_members m on m.user_id = a.granted_by and m.role = 'elder'
        where a.user_id = auth.uid() and a.household_id = p_household and m.household_id = p_household)
    else false end
$$;

-- Scadenze in (p_from, p_to], calcolate sull'ora locale: segue da sola il cambio dell'ora.
create function private.schedule(p_household uuid, p_from timestamptz, p_to timestamptz)
returns table (reminder_id uuid, due_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct r.id, (d.day::date + t.t) at time zone h.timezone
  from public.reminders r
  join public.households h on h.id = r.household_id
  cross join generate_series((p_from at time zone h.timezone)::date::timestamp,
                             (p_to at time zone h.timezone)::date::timestamp, interval '1 day') d(day)
  cross join unnest(r.times) t(t)
  where r.household_id = p_household and r.active
    and extract(isodow from d.day)::smallint = any (r.weekdays)
    and (d.day::date + t.t) at time zone h.timezone > p_from
    and (d.day::date + t.t) at time zone h.timezone <= p_to
$$;

-- Ripetibile senza duplicati. Recupera anche le scadenze passate a dispositivo spento.
create function private.generate_occurrences(p_household uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.reminder_occurrences
    (household_id, reminder_id, kind, name, due_at, prompt_at, deadline, expires_at)
  select h.id, r.id, r.kind, r.name, s.due_at, s.due_at, s.due_at + interval '30 minutes',
         s.due_at + make_interval(days => h.reminder_retention_days)
  from public.households h
  cross join lateral private.schedule(h.id, now() - interval '1 day', now()) s
  join public.reminders r on r.id = s.reminder_id
  where (p_household is null or h.id = p_household)
    and s.due_at > private.reminder_consent_since(h.id)
    and s.due_at > r.updated_at
  on conflict (reminder_id, due_at) do nothing
$$;

create function private.require_reminders() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.my_household();
begin
  if v_household is null or not private.can_use_reminders(v_household) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_household;
end $$;

-- ---------- Consenso e permessi (solo anziano) ----------

create function public.set_reminder_consent(p_granted boolean, p_text_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  insert into public.reminder_consents (household_id, granted, decided_by, text_version)
    values (v_household, p_granted, auth.uid(), p_text_version);
  if not p_granted then
    delete from public.reminder_occurrences
      where household_id = v_household and confirmed_at is null and deadline > now();
  end if;
end $$;

create function public.set_reminder_access(p_user uuid, p_can_view boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.reminder_access where household_id = v_household and user_id = p_user;
  if not p_can_view then return; end if;
  if not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_user and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.reminder_access (household_id, user_id, granted_by)
    values (v_household, p_user, auth.uid());
end $$;

create function public.set_reminder_retention(p_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.households set reminder_retention_days = p_days where id = v_household;
  update public.reminder_occurrences set expires_at = least(expires_at, due_at + make_interval(days => p_days))
    where household_id = v_household;
end $$;

create function public.delete_reminder_data()
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.reminder_occurrences where household_id = v_household;
  delete from public.reminders where household_id = v_household;
end $$;

-- ---------- Gestione (famiglia autorizzata) ----------

create function public.save_reminder(p_id uuid, p_kind public.reminder_kind, p_name text,
  p_times time[], p_weekdays smallint[], p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_reminders(); v_id uuid;
begin
  perform private.require_role('family');
  -- Fissa le scadenze già arrivate prima di cambiare le regole.
  perform private.generate_occurrences(v_household);
  p_times := array(select distinct t from unnest(p_times) t order by t);
  p_weekdays := array(select distinct d from unnest(p_weekdays) d order by d);
  if p_id is null then
    insert into public.reminders (household_id, kind, name, times, weekdays, active)
      values (v_household, p_kind, trim(p_name), p_times, p_weekdays, p_active) returning id into v_id;
  else
    update public.reminders set kind = p_kind, name = trim(p_name), times = p_times,
        weekdays = p_weekdays, active = p_active, updated_at = now()
      where id = p_id and household_id = v_household returning id into v_id;
    if v_id is null then raise exception 'not_found'; end if;
    if not p_active then
      delete from public.reminder_occurrences
        where reminder_id = v_id and confirmed_at is null and deadline > now();
    end if;
  end if;
  return v_id;
end $$;

create function public.delete_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_reminders();
begin
  perform private.require_role('family');
  delete from public.reminder_occurrences
    where reminder_id = p_id and household_id = v_household and confirmed_at is null and deadline > now();
  delete from public.reminders where id = p_id and household_id = v_household;
  if not found then raise exception 'not_found'; end if;
end $$;

-- ---------- Risposte (solo anziano) ----------

create function public.due_reminders()
returns table (id uuid, kind public.reminder_kind, name text, due_at timestamptz,
               can_snooze boolean, seconds_left int)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder');
begin
  if private.reminder_consent_since(v_household) is null then return; end if;
  perform private.generate_occurrences(v_household);
  return query
    select o.id, o.kind, o.name, o.due_at,
           o.snoozes < 2 and now() + interval '15 minutes' < o.due_at + interval '1 hour',
           ceil(extract(epoch from o.deadline - now()))::int
    from public.reminder_occurrences o
    where o.household_id = v_household and o.confirmed_at is null
      and o.prompt_at <= now() and o.deadline > now()
    order by o.due_at, o.name;
end $$;

create function public.mark_reminder_shown(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.reminder_occurrences set shown_at = now()
    where id = p_id and household_id = v_household and shown_at is null and deadline > now();
end $$;

create function public.confirm_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.reminder_occurrences set confirmed_at = now(), shown_at = coalesce(shown_at, now())
    where id = p_id and household_id = v_household and confirmed_at is null and deadline > now();
  if found then return; end if;
  -- Doppio tocco: la prima risposta resta valida.
  if not exists (select 1 from public.reminder_occurrences
      where id = p_id and household_id = v_household and confirmed_at is not null) then
    raise exception 'reminder_closed';
  end if;
end $$;

create function public.undo_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.reminder_occurrences set confirmed_at = null
    where id = p_id and household_id = v_household and confirmed_at > now() - interval '5 minutes';
  if not found then raise exception 'reminder_closed'; end if;
end $$;

-- "No, dopo": +15 minuti, al massimo due volte e mai oltre un'ora dalla scadenza.
create function public.snooze_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.reminder_occurrences set
      snoozes = snoozes + 1,
      shown_at = coalesce(shown_at, now()),
      prompt_at = now() + interval '15 minutes',
      deadline = least(due_at + interval '1 hour', greatest(deadline, now() + interval '30 minutes'))
    where id = p_id and household_id = v_household and confirmed_at is null
      and prompt_at <= now() and deadline > now()
      and snoozes < 2 and now() + interval '15 minutes' < due_at + interval '1 hour';
  if not found then raise exception 'reminder_closed'; end if;
end $$;

-- ---------- Lettura ----------

-- Unico modo di leggere promemoria e risposte. Le letture della famiglia finiscono nel registro,
-- al massimo una riga ogni 15 minuti perché la dashboard si aggiorna da sola.
create function public.reminder_board()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.require_role('elder', 'family', 'caregiver');
  v_consent boolean := private.reminder_consent_since(v_household) is not null;
  v_result jsonb;
begin
  if not private.can_use_reminders(v_household) then
    return jsonb_build_object('consent', v_consent, 'allowed', false, 'retention_days', null,
      'viewers', '[]'::jsonb, 'reminders', '[]'::jsonb, 'log', '[]'::jsonb, 'next', null);
  end if;
  perform private.generate_occurrences(v_household);

  select jsonb_build_object(
    'consent', v_consent, 'allowed', true,
    'retention_days', (select reminder_retention_days from public.households where id = v_household),
    'viewers', case when private.my_role() = 'elder' then
      (select coalesce(jsonb_agg(user_id), '[]') from public.reminder_access
        where household_id = v_household and granted_by = auth.uid()) else '[]'::jsonb end,
    'reminders', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'kind', kind, 'name', name, 'weekdays', weekdays, 'active', active,
        'times', (select jsonb_agg(to_char(t, 'HH24:MI') order by t) from unnest(times) t)) order by times[1], name), '[]')
      from public.reminders where household_id = v_household),
    'log', (select coalesce(jsonb_agg(to_jsonb(x) order by x.due_at desc), '[]') from (
        select o.id, o.kind, o.name, o.due_at, o.confirmed_at, o.prompt_at,
          case when o.confirmed_at is not null then 'confirmed'
               when o.deadline > now() then case when o.snoozes > 0 then 'postponed' else 'waiting' end
               when o.shown_at is not null then 'unconfirmed'
               else 'not_shown' end as status
        from public.reminder_occurrences o
        where o.household_id = v_household and o.expires_at > now()
        order by o.due_at desc limit 50) x),
    'next', case when v_consent then (select jsonb_build_object('kind', r.kind, 'name', r.name, 'due_at', s.due_at)
        from private.schedule(v_household, now(), now() + interval '8 days') s
        join public.reminders r on r.id = s.reminder_id order by s.due_at, r.name limit 1) end
  ) into v_result;

  if private.my_role() <> 'elder' and not exists (select 1 from public.access_log
      where household_id = v_household and user_id = auth.uid() and area = 'reminders'
        and created_at > now() - interval '15 minutes') then
    insert into public.access_log (household_id, user_id, viewer_name, area, event_count)
      select v_household, auth.uid(), display_name, 'reminders', jsonb_array_length(v_result -> 'log')
      from public.household_members where user_id = auth.uid();
  end if;
  return v_result;
end $$;

create or replace function private.purge_expired() returns int
language plpgsql security definer set search_path = '' as $$
declare v_count int; v_more int;
begin
  delete from public.events where expires_at <= now();
  get diagnostics v_count = row_count;
  delete from public.reminder_occurrences where expires_at <= now();
  get diagnostics v_more = row_count;
  delete from private.invites where expires_at < now();
  delete from private.invite_attempts where attempted_at < now() - interval '1 day';
  delete from public.access_log where created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  return v_count + v_more;
end $$;

select cron.schedule('generate-occurrences', '* * * * *', 'select private.generate_occurrences()');

-- ---------- Permessi ----------

alter table public.reminders enable row level security;
alter table public.reminder_occurrences enable row level security;
alter table public.reminder_consents enable row level security;
alter table public.reminder_access enable row level security;
revoke all on public.reminders, public.reminder_occurrences, public.reminder_consents,
  public.reminder_access from anon, authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
grant execute on function private.my_household(), private.my_role() to authenticated;
