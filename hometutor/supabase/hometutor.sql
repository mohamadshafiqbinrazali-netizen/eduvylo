-- Home Tutor (hometutor.eduvylo.com): registrations for a home-tuition service, stored in Eduvylo's
-- Supabase project but fully separate from Eduvylo's own tables.
-- Parents only submit through hometutor_register(); they can never read anything.
-- Only users listed in hometutor_admins can read and update registrations.
-- Safe to run more than once.

create table if not exists public.hometutor_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.hometutor_registrations (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  status text not null default 'baru' check (status in ('baru', 'dihubungi', 'disahkan', 'batal')),
  parent_name text not null check (char_length(parent_name) between 1 and 100),
  phone text not null check (phone ~ '^[0-9+ -]{9,20}$'),
  email text not null default '' check (char_length(email) <= 120),
  address text not null check (char_length(address) between 1 and 300),
  children jsonb not null check (jsonb_typeof(children) = 'array' and jsonb_array_length(children) between 1 and 6),
  mode text not null default '' check (char_length(mode) <= 40),
  days text[] not null default '{}' check (cardinality(days) <= 7),
  time_pref text not null default '' check (char_length(time_pref) <= 60),
  notes text not null default '' check (char_length(notes) <= 1000),
  admin_note text not null default '' check (char_length(admin_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hometutor_registrations_created_idx on public.hometutor_registrations (created_at desc);
create index if not exists hometutor_registrations_phone_idx on public.hometutor_registrations (phone, created_at desc);

alter table public.hometutor_admins enable row level security;
alter table public.hometutor_registrations enable row level security;

create or replace function public.hometutor_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hometutor_admins where user_id = (select auth.uid()))
$$;

drop policy if exists hometutor_admin_read on public.hometutor_registrations;
create policy hometutor_admin_read on public.hometutor_registrations
  for select to authenticated using (public.hometutor_is_admin());
drop policy if exists hometutor_admin_update on public.hometutor_registrations;
create policy hometutor_admin_update on public.hometutor_registrations
  for update to authenticated using (public.hometutor_is_admin()) with check (public.hometutor_is_admin());
drop policy if exists hometutor_admin_self on public.hometutor_admins;
create policy hometutor_admin_self on public.hometutor_admins
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.hometutor_registrations, public.hometutor_admins from anon, authenticated;
grant select on public.hometutor_registrations, public.hometutor_admins to authenticated;
grant update (status, admin_note, updated_at) on public.hometutor_registrations to authenticated;

-- A parent's registration. Validated here; returns the reference number shown to the parent.
create or replace function public.hometutor_register(p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := btrim(coalesce(p ->> 'phone', ''));
  v_kids jsonb := '[]'::jsonb;
  v_kid jsonb;
  v_ref text;
  v_days text[];
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 20000 then raise exception 'HT_INVALID'; end if;
  if (p ->> 'consent') is distinct from 'true' then raise exception 'HT_CONSENT'; end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 9 then raise exception 'HT_PHONE'; end if;
  -- flood guards: 3 registrations per phone a day, 60 an hour overall
  if (select count(*) from public.hometutor_registrations where phone = v_phone and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.hometutor_registrations where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'HT_LIMIT';
  end if;
  if jsonb_typeof(p -> 'children') is distinct from 'array' then raise exception 'HT_INVALID'; end if;
  for v_kid in select value from jsonb_array_elements(p -> 'children') loop
    if jsonb_typeof(v_kid) <> 'object' or btrim(coalesce(v_kid ->> 'name', '')) = '' or btrim(coalesce(v_kid ->> 'level', '')) = ''
       or jsonb_typeof(v_kid -> 'subjects') is distinct from 'array' or jsonb_array_length(v_kid -> 'subjects') not between 1 and 12 then
      raise exception 'HT_CHILD';
    end if;
    v_kids := v_kids || jsonb_build_object(
      'name', left(btrim(v_kid ->> 'name'), 100), 'level', left(btrim(v_kid ->> 'level'), 40),
      'school', left(btrim(coalesce(v_kid ->> 'school', '')), 120),
      'subjects', (select coalesce(jsonb_agg(left(btrim(s), 60)), '[]'::jsonb) from jsonb_array_elements_text(v_kid -> 'subjects') s where btrim(s) <> ''));
  end loop;
  select coalesce(array_agg(left(btrim(d), 20)), '{}') into v_days
    from (select d from jsonb_array_elements_text(case when jsonb_typeof(p -> 'days') = 'array' then p -> 'days' else '[]'::jsonb end) d limit 7) x;
  for i in 1..5 loop
    v_ref := 'HT-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYMMDD') || '-' || (1000 + floor(random() * 9000))::int;
    exit when not exists (select 1 from public.hometutor_registrations where ref = v_ref);
  end loop;
  insert into public.hometutor_registrations (ref, parent_name, phone, email, address, children, mode, days, time_pref, notes)
  values (v_ref, left(btrim(coalesce(p ->> 'parent_name', '')), 100), v_phone, left(btrim(coalesce(p ->> 'email', '')), 120),
          left(btrim(coalesce(p ->> 'address', '')), 300), v_kids, left(btrim(coalesce(p ->> 'mode', '')), 40), v_days,
          left(btrim(coalesce(p ->> 'time', '')), 60), left(btrim(coalesce(p ->> 'notes', '')), 1000));
  return v_ref;
exception
  when check_violation or not_null_violation then raise exception 'HT_INVALID';
end $$;

create or replace function public.hometutor_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists hometutor_registrations_touch on public.hometutor_registrations;
create trigger hometutor_registrations_touch before update on public.hometutor_registrations
  for each row execute function public.hometutor_touch();

revoke all on function public.hometutor_register(jsonb), public.hometutor_is_admin(), public.hometutor_touch() from public;
grant execute on function public.hometutor_register(jsonb) to anon, authenticated;
grant execute on function public.hometutor_is_admin() to authenticated;

-- Home Tutor: admins delete one student (child) from a registration, or the whole registration.
-- Removing the last child deletes the registration. p_child_name guards against a stale list:
-- if the child at that position is no longer the one the admin saw, nothing is changed (HT_STALE).
-- Safe to run more than once.
create or replace function public.hometutor_remove(p_id uuid, p_child int default null, p_child_name text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_kids jsonb;
begin
  if not public.hometutor_is_admin() then raise exception 'HT_FORBIDDEN'; end if;
  select children into v_kids from public.hometutor_registrations where id = p_id for update;
  if not found then raise exception 'HT_NOT_FOUND'; end if;
  if p_child is not null then
    if p_child < 0 or p_child >= jsonb_array_length(v_kids)
       or (v_kids -> p_child ->> 'name') is distinct from p_child_name then
      raise exception 'HT_STALE';
    end if;
    if jsonb_array_length(v_kids) > 1 then
      update public.hometutor_registrations set children = v_kids - p_child where id = p_id;
      return jsonb_build_object('deleted', false, 'children', v_kids - p_child);
    end if;
  end if;
  delete from public.hometutor_registrations where id = p_id;
  return jsonb_build_object('deleted', true);
end $$;

revoke all on function public.hometutor_remove(uuid, int, text) from public, anon;
grant execute on function public.hometutor_remove(uuid, int, text) to authenticated;
