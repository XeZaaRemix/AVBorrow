-- เจ้าหน้าที่ส่งมอบ/รับคืนพร้อม PIN, ยกเลิกรายการยืม (เฉพาะผู้ดูแล)

-- ===== เจ้าหน้าที่ส่งมอบ/รับคืน =====
create table public.av_handlers (
  id         bigint generated always as identity primary key,
  full_name  text not null unique check (length(trim(full_name)) between 1 and 120),
  pin_hash   text,
  active     boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.av_handlers enable row level security;
revoke all on public.av_handlers from anon, authenticated;
grant select (id, full_name, active, sort, created_at), insert (full_name, active, sort), update (full_name, active, sort), delete
  on public.av_handlers to authenticated;
create policy av_handlers_admin on public.av_handlers for all to authenticated
  using ((select public.av_is_admin())) with check ((select public.av_is_admin()));

-- ใครก็เห็นรายชื่อได้ แต่ไม่เห็น PIN
create view public.v_handlers with (security_invoker = false) as
select id, full_name, active, sort, (pin_hash is not null) as has_pin from public.av_handlers;
grant select on public.v_handlers to anon, authenticated;

create table public.av_pin_fails (
  id         bigint generated always as identity primary key,
  handler_id bigint not null references public.av_handlers (id) on delete cascade,
  at         timestamptz not null default now()
);
create index on public.av_pin_fails (handler_id, at);
alter table public.av_pin_fails enable row level security;
revoke all on public.av_pin_fails from anon, authenticated;

insert into public.av_handlers (full_name, sort) values
  ('นายอริย์ธัช วศินโรจนโภคิน', 1), ('นายทวีศักดิ์ สีทะ', 2), ('นางสาวพัชรินทร์ กองเงิน', 3);

-- คืนข้อความผิดพลาด หรือ null ถ้า PIN ถูก · ผิด 5 ครั้งใน 15 นาที ระงับชื่อนั้น 15 นาที
create function public.av_check_handler_pin(p_name text, p_pin text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_hash text;
begin
  select id, pin_hash into v_id, v_hash from public.av_handlers where full_name = trim(p_name) and active;
  if not found then return 'ไม่พบชื่อเจ้าหน้าที่ ' || coalesce(p_name, ''); end if;
  if v_hash is null then return 'เจ้าหน้าที่ ' || p_name || ' ยังไม่ได้ตั้ง PIN (ผู้ดูแลตั้งได้ที่ จัดการระบบ › เจ้าหน้าที่)'; end if;
  if (select count(*) from public.av_pin_fails where handler_id = v_id and at > now() - interval '15 minutes') >= 5 then
    return 'ใส่ PIN ผิดหลายครั้ง ระงับชื่อนี้ 15 นาที';
  end if;
  if coalesce(p_pin, '') = '' or extensions.crypt(p_pin, v_hash) <> v_hash then
    insert into public.av_pin_fails (handler_id) values (v_id);
    return 'PIN ไม่ถูกต้อง';
  end if;
  delete from public.av_pin_fails where handler_id = v_id;
  return null;
end;
$$;
revoke execute on function public.av_check_handler_pin(text, text) from public, anon, authenticated;

create function public.av_set_handler_pin(p_id bigint, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.av_is_admin() then raise exception 'ไม่มีสิทธิ์ทำรายการ' using errcode = '42501'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{6}$' then raise exception 'PIN ต้องเป็นตัวเลข 6 หลัก'; end if;
  update public.av_handlers set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf')) where id = p_id;
  if not found then raise exception 'ไม่พบเจ้าหน้าที่'; end if;
  delete from public.av_pin_fails where handler_id = p_id;
end;
$$;
revoke execute on function public.av_set_handler_pin(bigint, text) from public, anon;
grant execute on function public.av_set_handler_pin(bigint, text) to authenticated;

-- ===== ยกเลิกรายการยืม =====
alter table public.loans
  add column cancelled_at  timestamptz,
  add column cancel_reason text check (length(cancel_reason) <= 300),
  add column cancelled_by  uuid references auth.users (id);

-- ===== ยืม: ต้องใส่ PIN ของผู้ส่งมอบ =====
drop function public.borrow_assets(text, text[], text, text, date, text, text, timestamptz, text);
create function public.borrow_assets(
  p_borrower_code text, p_asset_codes text[], p_purpose text, p_place text, p_due_date date,
  p_phone text, p_email text, p_borrowed_at timestamptz, p_handed_by text, p_pin text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now         timestamptz := now();
  v_at          timestamptz := coalesce(p_borrowed_at, now());
  v_uid         uuid;
  v_borrower_id bigint;
  v_codes       text[];
  v_bad         text;
  v_loan_id     bigint;
  v_loan_no     text;
  v_err         text;
begin
  if coalesce(trim(p_handed_by), '') = '' then raise exception 'กรุณาเลือกผู้ส่งมอบอุปกรณ์ (รับอุปกรณ์กับใคร)'; end if;
  v_err := public.av_check_handler_pin(p_handed_by, p_pin);
  if v_err is not null then return jsonb_build_object('error', v_err); end if; -- ไม่ raise เพื่อให้บันทึกครั้งที่ผิดไว้

  if auth.uid() is not null and public.av_is_staff() then
    v_uid := auth.uid();
    insert into public.profiles (id, full_name, role, active)
    values (v_uid, coalesce(auth.jwt() ->> 'email', ''), 'admin', true)
    on conflict (id) do nothing;
  end if;

  if coalesce(trim(p_phone), '') = '' then raise exception 'กรุณาระบุหมายเลขโทรศัพท์'; end if;
  if trim(p_phone) !~ '^[0-9 +()-]{9,20}$' then raise exception 'หมายเลขโทรศัพท์ไม่ถูกต้อง'; end if;
  if coalesce(trim(p_email), '') <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'อีเมลไม่ถูกต้อง'; end if;
  if coalesce(trim(p_purpose), '') = '' then raise exception 'กรุณาระบุเพื่อใช้งาน / วัตถุประสงค์'; end if;
  if v_at > v_now + interval '1 day' or v_at < v_now - interval '30 days' then
    raise exception 'วันเวลายืมต้องอยู่ในช่วง 30 วันที่ผ่านมาถึงวันนี้';
  end if;
  if p_due_date is null or p_due_date < (v_at at time zone 'Asia/Bangkok')::date then
    raise exception 'กำหนดวันคืนต้องไม่ก่อนวันยืม';
  end if;

  select id into v_borrower_id from public.borrowers where code = upper(trim(p_borrower_code)) and active;
  if not found then raise exception 'ไม่พบผู้ยืม'; end if;

  select array_agg(distinct upper(trim(c))) into v_codes from unnest(p_asset_codes) as c where trim(c) <> '';
  if v_codes is null then raise exception 'ยังไม่ได้เลือกอุปกรณ์'; end if;
  if cardinality(v_codes) > 30 then raise exception 'ยืมได้ครั้งละไม่เกิน 30 ชิ้น'; end if;

  perform 1 from public.assets where code = any (v_codes) for update;

  select string_agg(c, ', ') into v_bad from unnest(v_codes) as c
  where not exists (select 1 from public.assets a where a.code = c);
  if v_bad is not null then raise exception 'ไม่พบเลขครุภัณฑ์: %', v_bad; end if;

  select string_agg(a.code || ' (' || a.status || ')', ', ') into v_bad
  from public.assets a where a.code = any (v_codes) and a.status <> 'available';
  if v_bad is not null then raise exception 'ยืมไม่ได้: %', v_bad; end if;

  v_loan_id := nextval(pg_get_serial_sequence('public.loans', 'id'));
  v_loan_no := 'L' || to_char(v_at at time zone 'Asia/Bangkok', 'YYMMDD') || '-' || v_loan_id;

  insert into public.loans (id, loan_no, borrower_id, purpose, place, due_date, borrowed_at, created_by,
                            borrower_phone, borrower_email, handed_by)
  values (v_loan_id, v_loan_no, v_borrower_id, left(trim(p_purpose), 300), left(nullif(trim(p_place), ''), 200), p_due_date, v_at, v_uid,
          trim(p_phone), nullif(trim(p_email), ''), left(trim(p_handed_by), 120));

  insert into public.loan_items (loan_id, asset_id)
  select v_loan_id, a.id from public.assets a where a.code = any (v_codes);

  perform set_config('app.via_rpc', 'on', true);
  update public.assets set status = 'borrowed' where code = any (v_codes);
  perform set_config('app.via_rpc', 'off', true);

  return jsonb_build_object('loan_id', v_loan_id, 'loan_no', v_loan_no, 'due_date', p_due_date, 'count', cardinality(v_codes));
end;
$$;

-- ===== คืน: ต้องใส่ PIN ของผู้รับคืน =====
drop function public.return_assets(jsonb, text, text);
create function public.return_assets(p_items jsonb, p_received_by text, p_place text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid;
  v_item      jsonb;
  v_code      text;
  v_condition public.return_condition;
  v_item_id   bigint;
  v_asset_id  bigint;
  v_count     int := 0;
  v_damaged   int := 0;
  v_check     int := 0;
  v_err       text;
begin
  if coalesce(trim(p_received_by), '') = '' then raise exception 'กรุณาเลือกผู้รับคืน (คืนกับใคร)'; end if;
  v_err := public.av_check_handler_pin(p_received_by, p_pin);
  if v_err is not null then return jsonb_build_object('error', v_err); end if;

  if auth.uid() is not null and public.av_is_staff() then
    v_uid := auth.uid();
    insert into public.profiles (id, full_name, role, active)
    values (v_uid, coalesce(auth.jwt() ->> 'email', ''), 'admin', true)
    on conflict (id) do nothing;
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ยังไม่ได้เลือกอุปกรณ์ที่คืน';
  end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'คืนได้ครั้งละไม่เกิน 100 ชิ้น'; end if;

  perform set_config('app.via_rpc', 'on', true);
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_code := upper(trim(v_item ->> 'code'));
    v_condition := coalesce(nullif(v_item ->> 'condition', ''), 'ok')::public.return_condition;

    select li.id, li.asset_id into v_item_id, v_asset_id
    from public.loan_items li join public.assets a on a.id = li.asset_id
    where a.code = v_code and li.returned_at is null
    for update of li;
    if not found then raise exception 'ไม่มีรายการยืมค้างของ %', v_code; end if;

    update public.loan_items
       set returned_at = now(), return_condition = v_condition,
           return_note = left(nullif(trim(v_item ->> 'note'), ''), 500), received_by = v_uid,
           received_by_name = left(trim(p_received_by), 120), return_place = left(nullif(trim(p_place), ''), 200)
     where id = v_item_id;

    update public.assets
       set status = (case v_condition when 'ok' then 'available' when 'damaged' then 'repair' else 'check' end)::public.asset_status
     where id = v_asset_id;

    v_count := v_count + 1;
    if v_condition = 'damaged' then v_damaged := v_damaged + 1; end if;
    if v_condition = 'incomplete' then v_check := v_check + 1; end if;
  end loop;
  perform set_config('app.via_rpc', 'off', true);
  return jsonb_build_object('count', v_count, 'damaged', v_damaged, 'check', v_check);
end;
$$;

-- ===== ยกเลิกรายการยืม (ผู้ดูแลเท่านั้น, ทำได้เมื่อยังไม่มีชิ้นใดคืน) =====
create function public.cancel_loan(p_loan_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.av_is_admin() then raise exception 'ยกเลิกรายการได้เฉพาะผู้ดูแลระบบ' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลที่ยกเลิก'; end if;
  perform 1 from public.loans where id = p_loan_id and cancelled_at is null for update;
  if not found then raise exception 'ไม่พบรายการยืม หรือถูกยกเลิกไปแล้ว'; end if;
  if exists (select 1 from public.loan_items where loan_id = p_loan_id and returned_at is not null) then
    raise exception 'มีอุปกรณ์บางชิ้นคืนแล้ว ยกเลิกทั้งรายการไม่ได้ ให้ใช้การคืนแทน';
  end if;

  update public.loans set cancelled_at = now(), cancel_reason = left(trim(p_reason), 300), cancelled_by = auth.uid() where id = p_loan_id;
  update public.loan_items set returned_at = now(), return_condition = 'ok', received_by = auth.uid(),
         return_note = left('ยกเลิกรายการ: ' || trim(p_reason), 500)
   where loan_id = p_loan_id;
  get diagnostics v_n = row_count;
  perform set_config('app.via_rpc', 'on', true);
  update public.assets set status = 'available'
   where id in (select asset_id from public.loan_items where loan_id = p_loan_id) and status = 'borrowed';
  perform set_config('app.via_rpc', 'off', true);
  return jsonb_build_object('count', v_n);
end;
$$;

revoke execute on function public.borrow_assets(text, text[], text, text, date, text, text, timestamptz, text, text) from public;
revoke execute on function public.return_assets(jsonb, text, text, text) from public;
revoke execute on function public.cancel_loan(bigint, text) from public, anon;
grant execute on function public.borrow_assets(text, text[], text, text, date, text, text, timestamptz, text, text) to anon, authenticated;
grant execute on function public.return_assets(jsonb, text, text, text) to anon, authenticated;
grant execute on function public.cancel_loan(bigint, text) to authenticated;

-- ประวัติ: บอกว่ายกเลิก
drop view public.v_loan_history;
create view public.v_loan_history with (security_invoker = false) as
select li.id as item_id, l.id as loan_id, l.loan_no, l.borrowed_at, l.due_date,
       b.code as borrower_code, b.full_name as borrower_name, b.type as borrower_type,
       case when (select auth.role()) = 'authenticated' then l.borrower_phone end as phone,
       case when (select auth.role()) = 'authenticated' then l.borrower_email end as email,
       a.code as asset_code, a.name as asset_name, l.purpose, l.place,
       li.returned_at, li.return_condition, li.return_note, li.return_place,
       coalesce(l.handed_by, pb.full_name) as lent_by,
       coalesce(li.received_by_name, pr.full_name) as received_by,
       l.cancelled_at, l.cancel_reason
from public.loan_items li
join public.loans l      on l.id = li.loan_id
join public.assets a     on a.id = li.asset_id
join public.borrowers b  on b.id = l.borrower_id
left join public.profiles pb on pb.id = l.created_by
left join public.profiles pr on pr.id = li.received_by;
grant select on public.v_loan_history to anon, authenticated;
