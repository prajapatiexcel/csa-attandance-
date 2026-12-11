-- CSA Attendance · Supabase schema
-- Staff-only portal (Admin & Attendant). Trainees are registered by Name only.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  full_name text not null default '',
  session text not null default '2026-27',
  email text,
  role text not null default 'student' check (role in ('student','attendant','admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  attendance_date date not null default current_date,
  session_type text not null check (session_type in ('English class','Daily class','Afternoon session')),
  status text not null check (status in ('Present','Absent')),
  marked_by uuid not null references public.profiles(id),
  marked_at timestamptz not null default now(),
  unique(student_id, attendance_date, session_type)
);

create table if not exists public.holidays (
  holiday_date date primary key,
  reason text not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create or replace function public.is_csa_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;
revoke all on function public.is_csa_admin() from public;
grant execute on function public.is_csa_admin() to authenticated;

create or replace function public.is_csa_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = (select auth.uid()) and role in ('admin','attendant'));
$$;
revoke all on function public.is_csa_staff() from public;
grant execute on function public.is_csa_staff() to authenticated;

create or replace function public.validate_attendance_calendar()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamp := (now() at time zone 'Asia/Kolkata');
  v_today date := v_now::date;
  v_time time := v_now::time;
  v_dow int := extract(isodow from new.attendance_date)::int;
begin
  if auth.uid() is not null then
    new.marked_by := auth.uid();
  end if;
  new.marked_at := now();

  if not exists (select 1 from public.profiles where id = new.student_id and role = 'student' and is_active = true) then
    raise exception 'Attendance can only be recorded for active trainee accounts';
  end if;

  if v_dow in (6, 7) then
    raise exception 'Saturday and Sunday are default weekend leave days';
  end if;

  if new.session_type = 'English class' and v_dow not in (1, 3) then
    raise exception 'English class attendance is only available on Monday and Wednesday';
  end if;

  if exists (select 1 from public.holidays where holiday_date = new.attendance_date) then
    raise exception 'Attendance cannot be recorded on a centre holiday';
  end if;

  if not public.is_csa_admin() then
    if new.attendance_date <> v_today then
      raise exception 'Attendants can only mark attendance for today''s live date';
    end if;

    if new.session_type = 'English class' and not (v_time between time '09:00:00' and time '09:30:59') then
      raise exception 'English class attendance is only open from 9:00 AM to 9:30 AM';
    elsif new.session_type = 'Daily class' and v_dow in (1, 3) and not (v_time between time '10:00:00' and time '11:00:59') then
      raise exception 'Daily class attendance on Mon/Wed is only open from 10:00 AM to 11:00 AM';
    elsif new.session_type = 'Daily class' and v_dow not in (1, 3) and not (v_time between time '09:00:00' and time '10:00:59') then
      raise exception 'Daily class attendance is only open from 9:00 AM to 10:00 AM';
    elsif new.session_type = 'Afternoon session' and not (v_time between time '13:00:00' and time '14:45:59') then
      raise exception 'Afternoon session attendance is only open from 1:00 PM to 2:45 PM';
    end if;
  end if;

  return new;
end;
$$;
drop trigger if exists attendance_calendar_guard on public.attendance;
create trigger attendance_calendar_guard before insert or update on public.attendance
for each row execute procedure public.validate_attendance_calendar();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, full_name, session, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    '2026-27',
    new.email,
    'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.sync_auto_absent()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamp := (now() at time zone 'Asia/Kolkata');
  v_today date := v_now::date;
  v_time time := v_now::time;
  v_system_marker uuid;
begin
  select id into v_system_marker from public.profiles where role = 'admin' order by created_at asc limit 1;
  if v_system_marker is null then
    return;
  end if;

  insert into public.attendance (student_id, attendance_date, session_type, status, marked_by, marked_at)
  select
    p.id,
    d.dt::date,
    s.session_type,
    'Absent',
    v_system_marker,
    now()
  from public.profiles p
  cross join generate_series((p.created_at at time zone 'Asia/Kolkata')::date, v_today, interval '1 day') as d(dt)
  cross join (values ('English class'), ('Daily class'), ('Afternoon session')) as s(session_type)
  where p.role = 'student'
    and p.is_active = true
    and extract(isodow from d.dt) between 1 and 5
    and not exists (select 1 from public.holidays h where h.holiday_date = d.dt::date)
    and (s.session_type <> 'English class' or extract(isodow from d.dt) in (1, 3))
    and (
      d.dt::date < v_today
      or (
        d.dt::date = v_today and (
          (s.session_type = 'English class' and v_time > time '09:30:59')
          or (s.session_type = 'Daily class' and extract(isodow from d.dt) in (1, 3) and v_time > time '11:00:59')
          or (s.session_type = 'Daily class' and extract(isodow from d.dt) not in (1, 3) and v_time > time '10:00:59')
          or (s.session_type = 'Afternoon session' and v_time > time '14:45:59')
        )
      )
    )
  on conflict (student_id, attendance_date, session_type) do nothing;
end;
$$;
revoke all on function public.sync_auto_absent() from public;
grant execute on function public.sync_auto_absent() to authenticated;

alter table public.profiles enable row level security;
alter table public.attendance enable row level security;
alter table public.holidays enable row level security;

drop policy if exists "Students read own profile; staff read all" on public.profiles;
create policy "Staff read all profiles" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or public.is_csa_staff());

drop policy if exists "Staff register trainees" on public.profiles;
create policy "Staff register trainees" on public.profiles
  for insert to authenticated with check (public.is_csa_staff() and role = 'student');

drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles" on public.profiles
  for update to authenticated using (public.is_csa_admin()) with check (public.is_csa_admin());

drop policy if exists "Admins delete trainees" on public.profiles;
create policy "Admins delete trainees" on public.profiles
  for delete to authenticated using (public.is_csa_admin() and role = 'student');

drop policy if exists "Students read own attendance; staff read all" on public.attendance;
create policy "Staff read all attendance" on public.attendance
  for select to authenticated using (public.is_csa_staff());

drop policy if exists "Staff insert attendance" on public.attendance;
drop policy if exists "Staff update attendance" on public.attendance;
drop policy if exists "Admins delete attendance" on public.attendance;
create policy "Staff insert attendance" on public.attendance
  for insert to authenticated with check (public.is_csa_staff());
create policy "Staff update attendance" on public.attendance
  for update to authenticated using (public.is_csa_staff()) with check (public.is_csa_staff());
create policy "Admins delete attendance" on public.attendance
  for delete to authenticated using (public.is_csa_admin());

drop policy if exists "Authenticated users read holidays" on public.holidays;
create policy "Authenticated users read holidays" on public.holidays
  for select to authenticated using (true);
drop policy if exists "Admins manage holidays" on public.holidays;
create policy "Admins manage holidays" on public.holidays
  for all to authenticated using (public.is_csa_admin()) with check (public.is_csa_admin());

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.attendance, public.holidays to authenticated;

create index if not exists idx_profiles_session_role
  on public.profiles (session, role, full_name);

create index if not exists idx_attendance_date_session
  on public.attendance (attendance_date, session_type);
