-- รายชื่ออีเมลผู้ดูแล "เฉพาะระบบยืม-คืน" (ไม่ใช้ตาราง admins ที่ระบบหนังสือเรียนใช้ร่วม)
create table public.av_admin_emails (email text primary key check (email = lower(trim(email))), added_at timestamptz not null default now());
alter table public.av_admin_emails enable row level security;
revoke all on public.av_admin_emails from anon, authenticated;

create or replace function public.av_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and role = 'admin')
      or exists (select 1 from public.admins where lower(email) = lower(auth.jwt() ->> 'email'))
      or exists (select 1 from public.av_admin_emails where email = lower(auth.jwt() ->> 'email'));
$$;

-- เพิ่มผู้ดูแลด้วย SQL (ไม่เก็บอีเมลไว้ใน repo):
-- insert into public.av_admin_emails (email) values ('<email>');
