-- M0: nuclei, ruoli, consensi, dispositivi, camere, zone, eventi, log accessi.
-- Regola generale: le tabelle si leggono con RLS, ogni scrittura passa da una funzione.
-- Le due camere condividono la struttura ma mai consenso, permessi, eventi o retention.

create schema private;
grant usage on schema private to authenticated;

create type public.member_role as enum ('elder', 'family', 'caregiver');
create type public.camera_role as enum ('door', 'interior');
create type public.room_type as enum
  ('entrance', 'living_room', 'kitchen', 'hallway', 'other', 'bathroom', 'bedroom');
create type public.event_outcome as enum (
  'pending', 'camera_unavailable',
  'known_by_elder', 'unsure', 'help_requested',          -- porta: decide l'anziano
  'movement', 'no_movement', 'not_verifiable'            -- interna: mai un'emergenza
);

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  elder_name text not null check (length(trim(elder_name)) between 1 and 80),
  -- Modulo camera interna: spento per default, inclusione nel pacchetto base non decisa.
  interior_module_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households on delete cascade,
  -- In M0 una persona appartiene a un solo nucleo.
  user_id uuid primary key references auth.users on delete cascade,
  role public.member_role not null,
  display_name text not null check (length(trim(display_name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (household_id, user_id)
);
create unique index one_elder_per_household
  on public.household_members (household_id) where role = 'elder';

create table private.invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  role public.member_role not null,
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index on private.invites (household_id);

create table private.invite_attempts (
  user_id uuid not null references auth.users on delete cascade,
  attempted_at timestamptz not null default now()
);
create index on private.invite_attempts (user_id, attempted_at);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (id, household_id)
);
create index on public.devices (household_id);

create table public.zones (
  household_id uuid not null references public.households on delete cascade,
  room public.room_type not null,
  allowed boolean not null,
  primary key (household_id, room),
  constraint private_rooms_never_allowed
    check (not (allowed and room in ('bathroom', 'bedroom')))
);

create table public.cameras (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  role public.camera_role not null,
  device_id uuid not null,
  media_device_id text not null check (length(media_device_id) between 1 and 256),
  room public.room_type not null
    constraint no_camera_in_private_rooms check (room not in ('bathroom', 'bedroom')),
  created_at timestamptz not null default now(),
  foreign key (device_id, household_id)
    references public.devices (id, household_id) on delete cascade,
  unique (household_id, role),
  -- La stessa webcam non può coprire entrambi i ruoli.
  constraint one_role_per_physical_camera unique (device_id, media_device_id)
);

-- Impostazioni per ruolo camera: sopravvivono alla sostituzione della webcam.
create table public.camera_settings (
  household_id uuid not null references public.households on delete cascade,
  camera_role public.camera_role not null,
  retention_days int not null default 30 check (retention_days between 1 and 30),
  primary key (household_id, camera_role)
);

-- Registro in sola aggiunta: vale l'ultima riga per camera.
create table public.consents (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  camera_role public.camera_role not null,
  granted boolean not null,
  decided_by uuid references auth.users on delete set null,
  text_version text not null,
  created_at timestamptz not null default now()
);
create index on public.consents (household_id, camera_role, id desc);

-- Chi può vedere gli eventi di quale camera: lo decide l'anziano, camera per camera.
create table public.camera_access (
  household_id uuid not null,
  user_id uuid not null,
  camera_role public.camera_role not null,
  primary key (user_id, camera_role),
  foreign key (household_id, user_id)
    references public.household_members (household_id, user_id) on delete cascade
);
create index on public.camera_access (household_id);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  camera_role public.camera_role not null,
  outcome public.event_outcome not null default 'pending',
  simulated boolean not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint outcome_matches_camera check (
    outcome in ('pending', 'camera_unavailable')
    or (camera_role = 'door' and outcome in ('known_by_elder', 'unsure', 'help_requested'))
    or (camera_role = 'interior' and outcome in ('movement', 'no_movement', 'not_verifiable'))
  )
);
create index on public.events (household_id, created_at desc);
create index on public.events (expires_at);

create table public.access_log (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  user_id uuid references auth.users on delete set null,
  viewer_name text not null,
  camera_role public.camera_role not null,
  event_count int not null,
  created_at timestamptz not null default now()
);
create index on public.access_log (household_id, created_at desc);

create view public.current_consents with (security_invoker = true) as
  select distinct on (household_id, camera_role)
    household_id, camera_role, granted, created_at
  from public.consents
  order by household_id, camera_role, id desc;

-- ---------- Funzioni di supporto ----------

create function private.my_household() returns uuid
language sql stable security definer set search_path = '' as
$$ select household_id from public.household_members where user_id = (select auth.uid()) $$;

create function private.my_role() returns public.member_role
language sql stable security definer set search_path = '' as
$$ select role from public.household_members where user_id = (select auth.uid()) $$;

create function private.has_consent(p_household uuid, p_role public.camera_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select granted from public.consents
    where household_id = p_household and camera_role = p_role
    order by id desc limit 1), false)
$$;

-- Restituisce il nucleo di chi chiama, o interrompe se il ruolo non è ammesso.
create function private.require_role(variadic p_roles public.member_role[]) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() is null or not (private.my_role() = any (p_roles)) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return private.my_household();
end $$;

-- ---------- Nucleo e inviti ----------

create function public.create_household(p_name text, p_elder_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.households (name, elder_name) values (p_name, p_elder_name) returning id into v_id;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (v_id, auth.uid(), 'family', p_display_name);
  insert into public.zones (household_id, room, allowed)
    select v_id, r, r not in ('bathroom', 'bedroom')
    from unnest(enum_range(null::public.room_type)) r;
  insert into public.camera_settings (household_id, camera_role)
    values (v_id, 'door'), (v_id, 'interior');
  return v_id;
end $$;

create function public.create_invite(p_role public.member_role)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.require_role('family');
  v_code text;
  v_bytes bytea := extensions.gen_random_bytes(5);
begin
  -- 8 cifre da un generatore crittografico; il codice in chiaro non viene salvato.
  v_code := lpad((
    ((get_byte(v_bytes,0)::bigint << 32) + (get_byte(v_bytes,1)::bigint << 24)
     + (get_byte(v_bytes,2) << 16) + (get_byte(v_bytes,3) << 8) + get_byte(v_bytes,4))
    % 100000000)::text, 8, '0');
  delete from private.invites
    where (household_id = v_household and role = p_role) or expires_at < now();
  insert into private.invites (household_id, role, code_hash, expires_at)
    values (v_household, p_role,
            encode(extensions.digest(v_code, 'sha256'), 'hex'), now() + interval '30 minutes');
  return v_code;
end $$;

-- Non usa eccezioni per il codice errato: annullerebbero il conteggio dei tentativi.
create function public.redeem_invite(p_code text, p_display_name text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_inv private.invites; v_name text;
begin
  if auth.uid() is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if private.my_household() is not null then return 'already_member'; end if;
  if (select count(*) from private.invite_attempts
      where user_id = auth.uid() and attempted_at > now() - interval '15 minutes') >= 5 then
    return 'too_many_attempts';
  end if;
  insert into private.invite_attempts (user_id) values (auth.uid());

  update private.invites set used_at = now()
    where code_hash = encode(extensions.digest(regexp_replace(p_code, '\D', '', 'g'), 'sha256'), 'hex')
      and used_at is null and expires_at > now()
    returning * into v_inv;
  if v_inv.id is null then return 'invalid_code'; end if;

  v_name := nullif(trim(p_display_name), '');
  if v_inv.role = 'elder' then
    select elder_name into v_name from public.households where id = v_inv.household_id;
    -- Nuovo collegamento dell'anziano: si riparte senza consensi, permessi e camere.
    if exists (select 1 from public.household_members
               where household_id = v_inv.household_id and role = 'elder') then
      delete from public.household_members where household_id = v_inv.household_id and role = 'elder';
      delete from public.camera_access where household_id = v_inv.household_id;
      delete from public.devices where household_id = v_inv.household_id;
      insert into public.consents (household_id, camera_role, granted, decided_by, text_version)
        values (v_inv.household_id, 'door', false, auth.uid(), 'reset'),
               (v_inv.household_id, 'interior', false, auth.uid(), 'reset');
    end if;
  end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (v_inv.household_id, auth.uid(), v_inv.role, coalesce(v_name, 'Senza nome'));
  return 'ok';
end $$;

-- ---------- Configurazione ----------

create function public.set_interior_module(p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family', 'elder');
begin
  update public.households set interior_module_enabled = p_enabled where id = v_household;
end $$;

-- Famiglia e anziano possono escludere una stanza; solo l'anziano può riammetterla.
create function public.set_zone(p_room public.room_type, p_allowed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('family', 'elder');
begin
  if p_allowed then perform private.require_role('elder'); end if;
  update public.zones set allowed = p_allowed where household_id = v_household and room = p_room;
end $$;

create function public.set_consent(p_role public.camera_role, p_granted boolean, p_text_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  insert into public.consents (household_id, camera_role, granted, decided_by, text_version)
    values (v_household, p_role, p_granted, auth.uid(), p_text_version);
end $$;

create function public.set_camera_access(p_user uuid, p_role public.camera_role, p_can_view boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  if not p_can_view then
    delete from public.camera_access
      where household_id = v_household and user_id = p_user and camera_role = p_role;
    return;
  end if;
  -- In M0 gli eventi camera sono visibili solo alla famiglia, non ai badanti.
  if not exists (select 1 from public.household_members
      where household_id = v_household and user_id = p_user and role = 'family') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.camera_access (household_id, user_id, camera_role)
    values (v_household, p_user, p_role) on conflict do nothing;
end $$;

create function public.set_retention(p_role public.camera_role, p_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.camera_settings set retention_days = p_days
    where household_id = v_household and camera_role = p_role;
  -- Accorciare vale anche per il passato; allungare no.
  update public.events set expires_at = least(expires_at, created_at + make_interval(days => p_days))
    where household_id = v_household and camera_role = p_role;
end $$;

create function public.register_device(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder'); v_id uuid;
begin
  insert into public.devices (household_id, name) values (v_household, p_name) returning id into v_id;
  return v_id;
end $$;

create function public.assign_camera(
  p_role public.camera_role, p_device uuid, p_media_device_id text, p_room public.room_type)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  if not private.has_consent(v_household, p_role) then raise exception 'consent_missing'; end if;
  if not exists (select 1 from public.zones
      where household_id = v_household and room = p_room and allowed) then
    raise exception 'zone_not_allowed';
  end if;
  insert into public.cameras (household_id, role, device_id, media_device_id, room)
    values (v_household, p_role, p_device, p_media_device_id, p_room)
  on conflict (household_id, role) do update
    set device_id = excluded.device_id, media_device_id = excluded.media_device_id, room = excluded.room;
exception when unique_violation then
  raise exception 'camera_already_used';
end $$;

-- ---------- Controlli ed eventi ----------

-- Unico punto che autorizza l'uso di una camera. Va chiamato PRIMA di accenderla.
create function public.start_check(p_role public.camera_role, p_device uuid)
returns table (event_id uuid, media_device_id text)
language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder'); v_cam public.cameras; v_event uuid;
begin
  if p_role = 'interior' and not (select interior_module_enabled
      from public.households where id = v_household) then
    raise exception 'module_disabled';
  end if;
  if not private.has_consent(v_household, p_role) then raise exception 'consent_missing'; end if;
  select * into v_cam from public.cameras c where c.household_id = v_household and c.role = p_role;
  -- Nessun ripiego sull'altra camera.
  if v_cam.id is null then raise exception 'camera_missing'; end if;
  if v_cam.device_id is distinct from p_device then raise exception 'wrong_device'; end if;
  if not exists (select 1 from public.zones z
      where z.household_id = v_household and z.room = v_cam.room and z.allowed) then
    raise exception 'zone_not_allowed';
  end if;
  insert into public.events (household_id, camera_role, simulated, expires_at)
    select v_household, p_role, p_role = 'interior', now() + make_interval(days => s.retention_days)
    from public.camera_settings s where s.household_id = v_household and s.camera_role = p_role
    returning id into v_event;
  return query select v_event, v_cam.media_device_id;
end $$;

create function public.finish_check(p_event uuid, p_outcome public.event_outcome)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  update public.events set outcome = p_outcome
    where id = p_event and household_id = v_household and outcome = 'pending';
  if not found then raise exception 'event_not_open'; end if;
end $$;

-- Unico modo di leggere gli eventi: filtra per permesso e registra la lettura.
create function public.list_events(p_limit int default 50)
returns table (id uuid, camera_role public.camera_role, outcome public.event_outcome,
               simulated boolean, created_at timestamptz, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_household uuid := private.require_role('elder', 'family', 'caregiver');
  v_role public.member_role := private.my_role();
begin
  return query
  with visible as (
    select e.id, e.camera_role, e.outcome, e.simulated, e.created_at, e.expires_at
    from public.events e
    where e.household_id = v_household and e.expires_at > now()
      and (v_role = 'elder' or (
        v_role = 'family'
        and private.has_consent(v_household, e.camera_role)
        and exists (select 1 from public.camera_access a
          where a.user_id = auth.uid() and a.camera_role = e.camera_role)))
    order by e.created_at desc
    limit least(greatest(p_limit, 1), 100)
  ), logged as (
    insert into public.access_log (household_id, user_id, viewer_name, camera_role, event_count)
    select v_household, auth.uid(), m.display_name, v.camera_role, count(*)
    from visible v join public.household_members m on m.user_id = auth.uid()
    where v_role <> 'elder'
    group by m.display_name, v.camera_role
  )
  select * from visible;
end $$;

create function public.delete_events(p_role public.camera_role)
returns int language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder'); v_count int;
begin
  delete from public.events where household_id = v_household and camera_role = p_role;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Cancella tutto il nucleo e l'accesso anonimo dell'anziano.
create function public.delete_household()
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid := private.require_role('elder');
begin
  delete from public.households where id = v_household;
  delete from auth.users where id = auth.uid() and is_anonymous;
end $$;

create function private.purge_expired() returns int
language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  delete from public.events where expires_at <= now();
  get diagnostics v_count = row_count;
  delete from private.invites where expires_at < now();
  delete from private.invite_attempts where attempted_at < now() - interval '1 day';
  -- Il log accessi segue la retention massima degli eventi.
  delete from public.access_log where created_at < now() - interval '30 days';
  return v_count;
end $$;

create extension if not exists pg_cron;
select cron.schedule('purge-expired', '7 * * * *', 'select private.purge_expired()');

-- ---------- Permessi ----------

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.devices enable row level security;
alter table public.zones enable row level security;
alter table public.cameras enable row level security;
alter table public.camera_settings enable row level security;
alter table public.consents enable row level security;
alter table public.camera_access enable row level security;
alter table public.events enable row level security;       -- nessuna policy: solo list_events
alter table public.access_log enable row level security;
alter table private.invites enable row level security;
alter table private.invite_attempts enable row level security;

create policy read_own on public.households for select to authenticated
  using (id = (select private.my_household()));
create policy read_own on public.household_members for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.devices for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.zones for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.cameras for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.camera_settings for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.consents for select to authenticated
  using (household_id = (select private.my_household()));
create policy read_own on public.camera_access for select to authenticated
  using (household_id = (select private.my_household())
         and (user_id = (select auth.uid()) or (select private.my_role()) = 'elder'));
create policy elder_reads on public.access_log for select to authenticated
  using (household_id = (select private.my_household()) and (select private.my_role()) = 'elder');

revoke all on all tables in schema public from anon, authenticated;
grant select on public.households, public.household_members, public.devices, public.zones,
  public.cameras, public.camera_settings, public.consents, public.current_consents,
  public.camera_access, public.access_log to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema public to authenticated;
grant execute on function private.my_household(), private.my_role() to authenticated;
