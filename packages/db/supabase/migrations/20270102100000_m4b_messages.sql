-- M4b: messaggi scritti dei familiari, mostrati in grande e letti dal tablet.
-- Niente audio. Scrive solo chi è stato scelto dall'anziano attualmente collegato.

create type public.message_answer as enum ('read', 'call_me');
alter table public.households add column message_days int not null default 30 check (message_days in (7, 30));

-- La scelta della persona è il consenso: resta scritto chi l'ha dato, quando e su quale testo.
create table public.message_access (
  household_id uuid not null,
  user_id uuid primary key,
  granted_by uuid not null references auth.users on delete cascade,
  text_version text not null,
  created_at timestamptz not null default now(),
  foreign key (household_id, user_id) references public.household_members (household_id, user_id) on delete cascade
);
create index on public.message_access (household_id);
create index on public.message_access (granted_by);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  sender_id uuid not null,
  elder_id uuid not null,   -- un nuovo dispositivo dell'anziano non eredita i messaggi
  body text not null check (length(body) between 1 and 300),
  created_at timestamptz not null default now(),
  shown_at timestamptz,
  answer public.message_answer,
  answered_at timestamptz,
  push_claimed_at timestamptz,
  expires_at timestamptz not null,
  check ((answer is null) = (answered_at is null)),
  foreign key (household_id, sender_id) references public.household_members (household_id, user_id) on delete cascade,
  foreign key (household_id, elder_id) references public.household_members (household_id, user_id) on delete cascade
);
create index on public.messages (household_id, created_at desc);
create index on public.messages (sender_id, created_at desc);
create index on public.messages (elder_id) where answer is null;
create index on public.messages (expires_at);

create function private.can_message(p_household uuid, p_family uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.message_access a
    join public.household_members e on e.household_id = a.household_id and e.user_id = a.granted_by and e.role = 'elder'
    where a.household_id = p_household and a.user_id = p_family)
$$;

-- ---------- Anziano ----------

-- La revoca elimina anche i messaggi di quella persona non ancora letti.
create function public.set_message_access(p_user uuid, p_allowed boolean, p_text_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.message_access where household_id = v_household and user_id = p_user;
  if not p_allowed then
    delete from public.messages where household_id = v_household and sender_id = p_user and answer is null;
    return;
  end if;
  if not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_user and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.message_access (household_id, user_id, granted_by, text_version)
    values (v_household, p_user, auth.uid(), p_text_version);
end $$;

-- Il più vecchio non ancora letto.
create function public.pending_message()
returns table (id uuid, name text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder');
begin
  return query select x.id, m.display_name, x.body, x.created_at
    from public.messages x join public.household_members m on m.user_id = x.sender_id
    where x.household_id = v_household and x.elder_id = auth.uid() and x.answer is null and x.expires_at > now()
      and private.can_message(v_household, x.sender_id)
    order by x.created_at, x.id limit 1;
end $$;

create function public.mark_message_shown(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('elder');
  update public.messages set shown_at = now() where id = p_id and elder_id = auth.uid() and shown_at is null;
end $$;

-- Vale la prima risposta; ripetere la stessa non è un errore.
create function public.answer_message(p_id uuid, p_answer public.message_answer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('elder');
  update public.messages set answer = p_answer, answered_at = now(), shown_at = coalesce(shown_at, now())
    where id = p_id and elder_id = auth.uid() and answer is null and expires_at > now();
  if not found and not exists (select 1 from public.messages where id = p_id and elder_id = auth.uid() and answer = p_answer) then
    raise exception 'message_gone';
  end if;
end $$;

create function public.set_message_days(p_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.households set message_days = p_days where id = v_household;
  update public.messages set expires_at = least(expires_at, created_at + make_interval(days => p_days)) where household_id = v_household;
  delete from public.messages where household_id = v_household and expires_at <= now();
end $$;

create function public.delete_messages()
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.messages where household_id = v_household;
end $$;

-- ---------- Famiglia ----------

create function public.send_message(p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family'); v_body text; v_id uuid;
begin
  perform 1 from public.households where id = v_household for update;
  if not private.can_message(v_household, auth.uid()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  v_body := trim(regexp_replace(p_body, '\s+', ' ', 'g'));
  if v_body is null or length(v_body) not between 1 and 300 then raise exception 'invalid_message'; end if;
  -- Il tablet non deve diventare una raffica di messaggi.
  if (select count(*) from public.messages where sender_id = auth.uid() and answer is null and expires_at > now()) >= 5
      or (select count(*) from public.messages where sender_id = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'too_many_messages';
  end if;
  insert into public.messages (household_id, sender_id, elder_id, body, expires_at)
    select v_household, auth.uid(), e.user_id, v_body, now() + make_interval(days => h.message_days)
      from public.households h join public.household_members e on e.household_id = h.id and e.role = 'elder'
      where h.id = v_household
    returning id into v_id;
  return v_id;
end $$;

create function public.delete_message(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('family');
  delete from public.messages where id = p_id and sender_id = auth.uid();
end $$;

-- L'anziano vede i messaggi ricevuti; un familiare solo i propri.
create function public.message_board()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder', 'family'); v_elder boolean := private.my_role() = 'elder';
begin
  return jsonb_build_object(
    'days', (select message_days from public.households where id = v_household),
    'allowed', not v_elder and private.can_message(v_household, auth.uid()),
    'people', case when v_elder then (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.display_name,
          'allowed', private.can_message(v_household, m.user_id)) order by m.created_at), '[]')
        from public.household_members m where m.household_id = v_household and m.role = 'family') else '[]'::jsonb end,
    'messages', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      select a.id, m.display_name as name, a.body, a.created_at, a.shown_at is not null as shown, a.answer
        from public.messages a join public.household_members m on m.user_id = a.sender_id
        where a.household_id = v_household and a.expires_at > now() and auth.uid() in (a.sender_id, a.elder_id)
        order by a.created_at desc limit 10) x));
end $$;

-- ---------- Funzione server ----------

-- Una sola notifica, e solo se l'anziano ha premuto "Chiamami".
create function public.claim_message_push(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('elder');
  update public.messages set push_claimed_at = now()
    where id = p_id and elder_id = auth.uid() and answer = 'call_me' and push_claimed_at is null;
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

create function public.message_endpoints(p_id uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select s.endpoint from public.push_subscriptions s join public.messages x on x.sender_id = s.user_id where x.id = p_id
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
  delete from public.messages where expires_at <= now();
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from private.invites where expires_at < now();
  delete from private.invite_attempts where attempted_at < now() - interval '1 day';
  delete from public.access_log where created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  return v_total;
end $$;

-- ---------- Permessi ----------

alter table public.message_access enable row level security;
alter table public.messages enable row level security;
revoke all on public.message_access, public.messages from anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_household(), private.my_role(), private.in_call(text) to authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text), public.call_alert_endpoints(uuid),
  public.call_endpoints(uuid), public.message_endpoints(uuid) from authenticated;
grant execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text), public.call_alert_endpoints(uuid),
  public.call_endpoints(uuid), public.message_endpoints(uuid) to service_role;
