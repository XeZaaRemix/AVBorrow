-- รายชื่อบุคลากรจากระบบหนังสือเรียน (options kind teacher/staff) เป็นผู้ยืมอัตโนมัติ
-- เพิ่มชื่อใหม่ -> เพิ่มผู้ยืม · เปลี่ยนชื่อ -> เปลี่ยนชื่อผู้ยืมตาม · ลบชื่อ -> ผู้ยืมยังอยู่ (เก็บประวัติ)

create or replace function public.av_sync_people_core() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_added int := 0;
  r record;
  v_prefix text;
  v_next int;
begin
  for r in
    select distinct on (o.value) o.kind, o.value, o.dept
    from public.options o
    where o.kind in ('teacher', 'staff') and length(trim(o.value)) > 0
      and not exists (select 1 from public.borrowers b where b.full_name = o.value)
    order by o.value, o.kind, o.sort
  loop
    v_prefix := case r.kind when 'teacher' then 'T' else 'S' end;
    select coalesce(max(substring(code from 2)::int), 0) + 1 into v_next
    from public.borrowers where code ~ ('^' || v_prefix || '[0-9]+$');
    insert into public.borrowers (code, full_name, type, department)
    values (v_prefix || lpad(v_next::text, 3, '0'), r.value,
            (case r.kind when 'teacher' then 'teacher' else 'staff' end)::public.borrower_type, r.dept);
    v_added := v_added + 1;
  end loop;
  return v_added;
end;
$$;
revoke execute on function public.av_sync_people_core() from public, anon, authenticated;

create or replace function public.av_sync_people() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.av_is_admin() then
    raise exception 'ไม่มีสิทธิ์ทำรายการ' using errcode = '42501';
  end if;
  return jsonb_build_object('added', public.av_sync_people_core());
end;
$$;

-- เปลี่ยนชื่อในระบบหนังสือเรียน: เปลี่ยนชื่อผู้ยืมตาม (ถ้ายังไม่มีชื่อใหม่)
create or replace function public.av_options_people_rename() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('teacher', 'staff') and old.kind = new.kind and old.value is distinct from new.value
     and not exists (select 1 from public.borrowers where full_name = new.value) then
    update public.borrowers set full_name = new.value where full_name = old.value;
  end if;
  return null;
end;
$$;

create or replace function public.av_options_people_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.av_sync_people_core();
  return null;
end;
$$;
revoke execute on function public.av_options_people_rename() from public, anon, authenticated;
revoke execute on function public.av_options_people_sync() from public, anon, authenticated;

create trigger zz_av_people_rename after update on public.options
  for each row execute function public.av_options_people_rename();
create trigger zz_av_people_sync after insert or update on public.options
  for each statement execute function public.av_options_people_sync();

-- ดึงรายชื่อที่มีอยู่ตอนนี้เข้ามาครั้งแรก
select public.av_sync_people_core();
