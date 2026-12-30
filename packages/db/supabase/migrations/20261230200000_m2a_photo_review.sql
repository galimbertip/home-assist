-- M2a: l'anziano può mandare la foto della porta a UN familiare scelto, che risponde.
-- La foto arriva qui già cifrata dalla funzione server: la chiave non è nel database.
-- Sta in una colonna e non nello Storage, così revoca e cancellazione la eliminano
-- nella stessa transazione.

create type public.photo_answer as enum ('known', 'do_not_open', 'will_call');

alter table public.households
  add column photo_retention_hours int not null default 24 check (photo_retention_hours between 1 and 24);

-- Registro in sola aggiunta. Il consenso vale per una persona precisa.
create table public.photo_consents (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  recipient_id uuid references auth.users on delete set null,   -- null = revocato
  decided_by uuid references auth.users on delete set null,
  text_version text not null,
  created_at timestamptz not null default now()
);
create index on public.photo_consents (household_id, id desc);

create table public.photo_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  event_id uuid not null unique references public.events on delete cascade,
  recipient_id uuid not null,
  ciphertext bytea check (octet_length(ciphertext) <= 1100000),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  photo_expires_at timestamptz not null,
  opened_at timestamptz,
  answer public.photo_answer,
  answered_at timestamptz,
  answer_seen_at timestamptz,
  foreign key (household_id, recipient_id)
    references public.household_members (household_id, user_id) on delete cascade
) with (
  -- Le versioni eliminate vanno rimosse presto anche dal disco.
  autovacuum_vacuum_threshold = 1, autovacuum_vacuum_scale_factor = 0,
  toast.autovacuum_vacuum_threshold = 1, toast.autovacuum_vacuum_scale_factor = 0
);
create index on public.photo_requests (household_id, recipient_id, created_at desc);

-- Solo servizi push noti: la funzione server non deve poter chiamare indirizzi arbitrari.
create table public.push_subscriptions (
  endpoint text primary key check (length(endpoint) <= 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

alter table public.access_log drop constraint access_log_area_check;
alter table public.access_log add constraint access_log_area_check check (area in ('camera', 'reminders', 'photo'));

-- ---------- Supporto ----------

-- Familiare autorizzato adesso, o null. Serve anche il consenso alla camera porta.
create function private.photo_recipient(p_household uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.recipient_id
  from (select * from public.photo_consents where household_id = p_household order by id desc limit 1) c
  join public.household_members e on e.household_id = p_household and e.role = 'elder' and e.user_id = c.decided_by
  join public.household_members r on r.household_id = p_household and r.role = 'family' and r.user_id = c.recipient_id
  where private.has_consent(p_household, 'door')
$$;

create function private.wipe_photos(p_household uuid) returns void
language sql security definer set search_path = '' as $$
  update public.photo_requests set ciphertext = null where household_id = p_household and ciphertext is not null
$$;

-- Ogni minuto: elimina le foto scadute o non più coperte da un consenso valido.
create function private.expire_photos() returns void
language sql security definer set search_path = '' as $$
  update public.photo_requests p set ciphertext = null
    where p.ciphertext is not null
      and (p.photo_expires_at <= now() or p.recipient_id is distinct from private.photo_recipient(p.household_id))
$$;
select cron.schedule('expire-photos', '* * * * *', 'select private.expire_photos()');

-- Ritirare il consenso alla camera porta elimina anche le foto già inviate.
create function private.on_door_consent_withdrawn() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.wipe_photos(new.household_id);
  return null;
end $$;
create trigger wipe_photos after insert on public.consents
  for each row when (new.camera_role = 'door' and not new.granted)
  execute function private.on_door_consent_withdrawn();

-- ---------- Anziano ----------

create function public.set_photo_consent(p_recipient uuid, p_text_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  if p_recipient is not null and not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_recipient and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.photo_consents (household_id, recipient_id, decided_by, text_version)
    values (v_household, p_recipient, auth.uid(), p_text_version);
  -- Anche cambiare persona elimina le foto inviate a quella di prima.
  perform private.wipe_photos(v_household);
end $$;

create function public.photo_settings()
returns table (recipient_id uuid, recipient_name text, retention_hours int, stored_photos int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder');
begin
  return query select m.user_id, m.display_name, h.photo_retention_hours,
      (select count(*)::int from public.photo_requests p where p.household_id = v_household and p.ciphertext is not null)
    from public.households h
    left join public.household_members m on m.user_id = private.photo_recipient(v_household)
    where h.id = v_household;
end $$;

create function public.set_photo_retention(p_hours int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.households set photo_retention_hours = p_hours where id = v_household;
  update public.photo_requests
    set photo_expires_at = least(photo_expires_at, created_at + make_interval(hours => p_hours))
    where household_id = v_household;
  perform private.expire_photos();
end $$;

create function public.delete_photos()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wipe_photos(private.require_role('elder'));
end $$;

-- Autorizza l'invio PRIMA che la funzione server cifri e salvi. Ripetibile se l'invio fallisce.
create function public.request_photo_review(p_event uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.require_role('elder');
  v_recipient uuid := private.photo_recipient(v_household);
  v_id uuid;
begin
  if v_recipient is null then raise exception 'photo_consent_missing'; end if;
  update public.events set outcome = 'help_requested'
    where id = p_event and household_id = v_household and camera_role = 'door'
      and outcome in ('pending', 'help_requested') and created_at > now() - interval '10 minutes';
  if not found then raise exception 'event_not_open'; end if;
  insert into public.photo_requests as p (household_id, event_id, recipient_id, photo_expires_at)
    select v_household, p_event, v_recipient, now() + make_interval(hours => photo_retention_hours)
      from public.households where id = v_household
    on conflict (event_id) do update set recipient_id = excluded.recipient_id where p.sent_at is null
    returning p.id into v_id;
  if v_id is null then raise exception 'event_not_open'; end if;
  return v_id;
end $$;

create function public.photo_review_status(p_id uuid)
returns table (answer public.photo_answer, seconds_left int)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_household uuid := private.require_role('elder');
begin
  update public.photo_requests set answer_seen_at = now()
    where id = p_id and household_id = v_household and answer is not null and answer_seen_at is null;
  return query select p.answer,
      greatest(0, ceil(extract(epoch from p.sent_at + interval '2 minutes' - now())))::int
    from public.photo_requests p where p.id = p_id and p.household_id = v_household;
end $$;

-- ---------- Familiare scelto ----------

create function public.my_photo_requests()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family', 'caregiver', 'elder');
begin
  return jsonb_build_object(
    'chosen', auth.uid() is not distinct from private.photo_recipient(v_household),
    'requests', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sent_at desc), '[]') from (
      select id, sent_at, answer, opened_at is not null as opened, answer_seen_at is not null as answer_seen,
        greatest(0, ceil(extract(epoch from sent_at + interval '2 minutes' - now())))::int as seconds_left,
        ciphertext is not null and photo_expires_at > now()
          and recipient_id is not distinct from private.photo_recipient(household_id) as has_photo
      from public.photo_requests
      where household_id = v_household and recipient_id = auth.uid()
        and sent_at > now() - interval '1 day'
      order by sent_at desc limit 10) x));
end $$;

-- Restituisce i byte CIFRATI e registra l'apertura. Li decifra solo la funzione server.
create function public.open_photo(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family'); v_cipher bytea;
begin
  update public.photo_requests set opened_at = coalesce(opened_at, now())
    where id = p_id and household_id = v_household and recipient_id = auth.uid()
      and auth.uid() is not distinct from private.photo_recipient(v_household)
      and ciphertext is not null and photo_expires_at > now()
    returning ciphertext into v_cipher;
  if v_cipher is null then raise exception 'photo_not_available'; end if;
  insert into public.access_log (household_id, user_id, viewer_name, area, event_count)
    select v_household, auth.uid(), display_name, 'photo', 1
    from public.household_members where user_id = auth.uid();
  return translate(encode(v_cipher, 'base64'), E'\n', '');
end $$;

-- Vale la prima risposta, entro 2 minuti. "La conosco" richiede di aver aperto la foto.
create function public.answer_photo(p_id uuid, p_answer public.photo_answer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family');
begin
  update public.photo_requests set answer = p_answer, answered_at = now()
    where id = p_id and household_id = v_household and recipient_id = auth.uid()
      and auth.uid() is not distinct from private.photo_recipient(v_household)
      and answer is null and sent_at > now() - interval '2 minutes'
      and (p_answer <> 'known' or opened_at is not null);
  if not found then raise exception 'answer_not_accepted'; end if;
end $$;

create function public.save_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('family');
  -- Lo stesso browser può passare a un altro account: vale l'ultimo.
  insert into public.push_subscriptions (endpoint, user_id) values (p_endpoint, auth.uid())
    on conflict (endpoint) do update set user_id = excluded.user_id;
end $$;

create function public.delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as
$$ delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid() $$;

-- ---------- Solo funzione server (service_role) ----------

create function public.attach_photo(p_id uuid, p_ciphertext text)
returns setof text language plpgsql security definer set search_path = '' as $$
declare v_recipient uuid;
begin
  -- Il consenso si ricontrolla qui: può essere stato ritirato durante l'invio.
  update public.photo_requests p set ciphertext = decode(p_ciphertext, 'base64'), sent_at = now()
    where p.id = p_id and p.sent_at is null
      and p.recipient_id is not distinct from private.photo_recipient(p.household_id)
    returning p.recipient_id into v_recipient;
  if v_recipient is null then raise exception 'photo_consent_missing'; end if;
  return query select endpoint from public.push_subscriptions where user_id = v_recipient;
end $$;

create function public.forget_push_endpoint(p_endpoint text)
returns void language sql security definer set search_path = '' as
$$ delete from public.push_subscriptions where endpoint = p_endpoint $$;

-- ---------- Permessi ----------

alter table public.photo_consents enable row level security;
alter table public.photo_requests enable row level security;
alter table public.push_subscriptions enable row level security;
revoke all on public.photo_consents, public.photo_requests, public.push_subscriptions from anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_household(), private.my_role() to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text) from authenticated;
grant execute on function public.attach_photo(uuid, text), public.forget_push_endpoint(text) to service_role;
