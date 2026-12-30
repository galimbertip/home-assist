-- Registrazioni chiuse per default: crea una casa solo un account approvato.
-- In locale le apre supabase/seed.sql, che online non viene mai eseguito.
create table private.registration (
  one boolean primary key default true check (one),
  open boolean not null default false
);
insert into private.registration default values;
create table private.approved_accounts (
  user_id uuid primary key references auth.users on delete cascade
);
revoke all on private.registration, private.approved_accounts from public, anon, authenticated;

create function private.check_registration() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not (select open from private.registration)
    and not exists (select 1 from private.approved_accounts where user_id = auth.uid()) then
    raise exception 'registration_closed' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function private.check_registration() from public, anon, authenticated;
create trigger check_registration before insert on public.households
  for each row execute function private.check_registration();
