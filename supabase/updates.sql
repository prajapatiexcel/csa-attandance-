-- CSA Attendance · Incremental SQL cleanup
-- Run this in Supabase SQL Editor to bring any earlier database up to date.

alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles alter column id set default gen_random_uuid();
alter table public.profiles add column if not exists is_active boolean not null default true;

drop function if exists public.student_portal_login(text, date);
drop index if exists public.idx_profiles_reg_dob;

alter table public.profiles drop column if exists registration_no;
alter table public.profiles drop column if exists dob;
alter table public.profiles drop column if exists father_name;
alter table public.profiles drop column if exists mobile;
alter table public.profiles drop column if exists address;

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

-- Auto-mark Absent for active trainees when a working-day session window has closed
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

-- Rename admin display name from 'super' to 'Administrator'
update public.profiles
set full_name = 'Administrator'
where role = 'admin' and lower(trim(full_name)) = 'super';

-- Allow Admins to delete mistyped student profiles (attendance cascades automatically)
drop policy if exists "Admins delete trainees" on public.profiles;
create policy "Admins delete trainees" on public.profiles
  for delete to authenticated using (public.is_csa_admin() and role = 'student');
grant delete on public.profiles to authenticated;
