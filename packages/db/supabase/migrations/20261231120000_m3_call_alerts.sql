-- M3: aiuto contro le truffe telefoniche.
-- Le domande restano sul dispositivo: qui arriva solo ciò che l'anziano sceglie di mandare a UN familiare.
-- Niente testo libero, audio o numero di chi ha chiamato.

create type public.call_reply as enum ('yes', 'no', 'unsure');
create type public.number_reason as enum ('scam', 'nuisance', 'other');

alter table public.households
  add column call_alert_days int not null default 30 check (call_alert_days in (7, 30));

create table public.call_alerts (
  id uuid primary key,   -- lo sceglie il dispositivo: ripetere l'invio non crea doppioni
  household_id uuid not null references public.households on delete cascade,
  recipient_id uuid not null,
  money public.call_reply not null,
  secrecy public.call_reply not null,
  identity public.call_reply not null,
  hurry public.call_reply not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  push_claimed_at timestamptz,
  acknowledged_at timestamptz,
  foreign key (household_id, recipient_id)
    references public.household_members (household_id, user_id) on delete cascade
);
create index on public.call_alerts (household_id, created_at desc);
create index on public.call_alerts (recipient_id, created_at desc);
create index on public.call_alerts (expires_at);

-- Elenco privato di ogni famiglia: nessun numero precaricato e niente condiviso tra case.
create table public.reported_numbers (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  number text not null check (number ~ '^\+[1-9][0-9]{5,14}$'),
  reason public.number_reason not null,
  added_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (household_id, number)
);

-- "0039 02 123", "+39 02123" e "02-123" sono lo stesso numero. Senza prefisso si intende l'Italia.
create function private.normal_number(p text) returns text
language sql immutable set search_path = '' as $$
  select case when n like '+%' then n when n like '00%' then '+' || substr(n, 3) else '+39' || n end
  from (select regexp_replace(p, '[\s().\-/]', '', 'g') as n) x
$$;

-- ---------- Anziano ----------

create function public.send_call_alert(p_id uuid, p_recipient uuid, p_money public.call_reply,
  p_secrecy public.call_reply, p_identity public.call_reply, p_hurry public.call_reply)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  if not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_recipient and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.call_alerts (id, household_id, recipient_id, money, secrecy, identity, hurry, expires_at)
    select p_id, v_household, p_recipient, p_money, p_secrecy, p_identity, p_hurry, now() + make_interval(days => call_alert_days)
      from public.households where id = v_household
    on conflict (id) do nothing;
  if not exists (select 1 from public.call_alerts
      where id = p_id and household_id = v_household and recipient_id = p_recipient) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;

-- Una sola notifica per avviso. La chiama la funzione server con l'identità dell'anziano.
create function public.claim_call_alert_push(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.call_alerts set push_claimed_at = now()
    where id = p_id and household_id = v_household and push_claimed_at is null;
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

create function public.set_call_alert_days(p_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.households set call_alert_days = p_days where id = v_household;
  update public.call_alerts set expires_at = least(expires_at, created_at + make_interval(days => p_days))
    where household_id = v_household;
  delete from public.call_alerts where household_id = v_household and expires_at <= now();
end $$;

create function public.delete_call_alerts()
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.call_alerts where household_id = v_household;
end $$;

-- ---------- Anziano e familiare ----------

-- L'anziano vede gli avvisi che ha mandato; un familiare solo quelli mandati a lui.
create function public.list_call_alerts()
returns table (id uuid, recipient_name text, money public.call_reply, secrecy public.call_reply,
  identity public.call_reply, hurry public.call_reply, created_at timestamptz, acknowledged boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder', 'family');
begin
  return query select a.id, m.display_name, a.money, a.secrecy, a.identity, a.hurry, a.created_at, a.acknowledged_at is not null
    from public.call_alerts a join public.household_members m on m.user_id = a.recipient_id
    where a.household_id = v_household and a.expires_at > now()
      and (private.my_role() = 'elder' or a.recipient_id = auth.uid())
    order by a.created_at desc limit 20;
end $$;

create function public.acknowledge_call_alert(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family');
begin
  update public.call_alerts set acknowledged_at = coalesce(acknowledged_at, now())
    where id = p_id and household_id = v_household and recipient_id = auth.uid() and expires_at > now();
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

create function public.list_reported_numbers()
returns table (id uuid, number text, reason public.number_reason, added_by_name text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder', 'family');
begin
  return query select n.id, n.number, n.reason, m.display_name, n.created_at
    from public.reported_numbers n
    left join public.household_members m on m.user_id = n.added_by and m.household_id = n.household_id
    where n.household_id = v_household order by n.created_at desc;
end $$;

-- Null = non è nell'elenco. Non significa che il numero sia affidabile.
create function public.check_number(p_number text)
returns public.number_reason language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder', 'family'); v_number text := private.normal_number(p_number);
begin
  if v_number !~ '^\+[1-9][0-9]{5,14}$' or v_number is null then raise exception 'invalid_number'; end if;
  return (select reason from public.reported_numbers where household_id = v_household and number = v_number);
end $$;

create function public.report_number(p_number text, p_reason public.number_reason)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family'); v_number text := private.normal_number(p_number);
begin
  if v_number !~ '^\+[1-9][0-9]{5,14}$' or v_number is null then raise exception 'invalid_number'; end if;
  if (select count(*) from public.reported_numbers where household_id = v_household) >= 200 then
    raise exception 'too_many_numbers';
  end if;
  insert into public.reported_numbers (household_id, number, reason, added_by) values (v_household, v_number, p_reason, auth.uid())
    on conflict (household_id, number) do update set reason = excluded.reason, added_by = excluded.added_by, created_at = now();
end $$;

create function public.delete_reported_number(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family');
begin
  delete from public.reported_numbers where id = p_id and household_id = v_household;
end $$;

-- ---------- Solo funzione server ----------

create function public.call_alert_endpoints(p_id uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select s.endpoint from public.push_subscriptions s
    join public.call_alerts a on a.recipient_id = s.user_id where a.id = p_id
$$;

create or replace function private.purge_expired() returns int
language plpgsql security definer set search_path = '' as $$
declare v_count int; v_more int; v_alerts int;
begin
  delete from public.events where expires_at <= now();
  get diagnostics v_count = row_count;
  delete from public.reminder_occurrences where expires_at <= now();
  get diagnostics v_more = row_count;
  delete from public.call_alerts where expires_at <= now();
  get diagnostics v_alerts = row_count;
  delete from private.invites where expires_at < now();
  delete from private.invite_attempts where attempted_at < now() - interval '1 day';
  delete from public.access_log where created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  return v_count + v_more + v_alerts;
end $$;

-- ---------- Permessi ----------

alter table public.call_alerts enable row level security;
alter table public.reported_numbers enable row level security;
revoke all on public.call_alerts, public.reported_numbers from anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_household(), private.my_role() to authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text),
  public.call_alert_endpoints(uuid) from authenticated;
grant execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text),
  public.call_alert_endpoints(uuid) to service_role;
