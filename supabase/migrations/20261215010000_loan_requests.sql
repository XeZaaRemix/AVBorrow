-- ขั้นตอนใหม่: ผู้ขอยื่นคำขอ (ไม่ต้องใช้ PIN) -> เจ้าหน้าที่ใส่ PIN อนุมัติ/ไม่อนุมัติ
-- รายการที่รออนุมัติจองอุปกรณ์ไว้ (unique index loan_items_one_open_per_asset) แต่สถานะครุภัณฑ์ยังเป็น "ว่าง"

alter table public.loans
  add column status text not null default 'approved' check (status in ('pending', 'approved', 'rejected')),
  add column requested_at timestamptz not null default now(),
  add column approved_at timestamptz,
  add column reject_reason text check (length(reject_reason) <= 300);
create index loans_pending_idx on public.loans (requested_at) where status = 'pending';

drop function public.borrow_assets(text, text[], text, text, date, text, text, timestamptz, text, text);

-- ===== ยื่นคำขอยืม (ทุกคน) =====
create function public.request_loan(
  p_borrower_code text, p_asset_codes text[], p_purpose text, p_place text, p_due_date date,
  p_phone text, p_email text, p_borrowed_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now(); v_at timestamptz := coalesce(p_borrowed_at, now());
  v_borrower_id bigint; v_codes text[]; v_bad text; v_loan_id bigint; v_loan_no text;
begin
  if coalesce(trim(p_phone), '') = '' then raise exception 'กรุณาระบุหมายเลขโทรศัพท์'; end if;
  if trim(p_phone) !~ '^[0-9 +()-]{9,20}$' then raise exception 'หมายเลขโทรศัพท์ไม่ถูกต้อง'; end if;
  if coalesce(trim(p_email), '') <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'อีเมลไม่ถูกต้อง'; end if;
  if coalesce(trim(p_purpose), '') = '' then raise exception 'กรุณาระบุเพื่อใช้งาน / วัตถุประสงค์'; end if;
  if v_at > v_now + interval '60 days' or v_at < v_now - interval '30 days' then
    raise exception 'วันเวลายืมต้องอยู่ในช่วง 30 วันที่ผ่านมาถึง 60 วันข้างหน้า';
  end if;
  if p_due_date is null or p_due_date < (v_at at time zone 'Asia/Bangkok')::date then raise exception 'กำหนดวันคืนต้องไม่ก่อนวันยืม'; end if;

  select id into v_borrower_id from public.borrowers where code = upper(trim(p_borrower_code)) and active;
  if not found then raise exception 'ไม่พบผู้ยืม'; end if;
  if (select count(*) from public.loans where borrower_id = v_borrower_id and status = 'pending') >= 5 then
    raise exception 'มีคำขอที่รออนุมัติอยู่แล้ว 5 รายการ กรุณารอเจ้าหน้าที่อนุมัติก่อน';
  end if;

  select array_agg(distinct upper(trim(c))) into v_codes from unnest(p_asset_codes) as c where trim(c) <> '';
  if v_codes is null then raise exception 'ยังไม่ได้เลือกอุปกรณ์'; end if;
  if cardinality(v_codes) > 30 then raise exception 'ยืมได้ครั้งละไม่เกิน 30 ชิ้น'; end if;

  perform 1 from public.assets where code = any (v_codes) for update;
  select string_agg(c, ', ') into v_bad from unnest(v_codes) as c where not exists (select 1 from public.assets a where a.code = c);
  if v_bad is not null then raise exception 'ไม่พบเลขครุภัณฑ์: %', v_bad; end if;
  select string_agg(a.code, ', ') into v_bad from public.assets a
   where a.code = any (v_codes) and (a.status <> 'available'
      or exists (select 1 from public.loan_items li where li.asset_id = a.id and li.returned_at is null));
  if v_bad is not null then raise exception 'อุปกรณ์ไม่ว่างหรือมีผู้ขอไว้แล้ว: %', v_bad; end if;

  v_loan_id := nextval(pg_get_serial_sequence('public.loans', 'id'));
  v_loan_no := 'L' || to_char(v_at at time zone 'Asia/Bangkok', 'YYMMDD') || '-' || v_loan_id;
  insert into public.loans (id, loan_no, borrower_id, purpose, place, due_date, borrowed_at, borrower_phone, borrower_email, status, requested_at)
  values (v_loan_id, v_loan_no, v_borrower_id, left(trim(p_purpose), 300), left(nullif(trim(p_place), ''), 200), p_due_date, v_at,
          trim(p_phone), nullif(trim(p_email), ''), 'pending', v_now);
  insert into public.loan_items (loan_id, asset_id) select v_loan_id, a.id from public.assets a where a.code = any (v_codes);
  return jsonb_build_object('loan_id', v_loan_id, 'loan_no', v_loan_no, 'due_date', p_due_date, 'count', cardinality(v_codes));
end;
$$;

-- ===== อนุมัติ (เจ้าหน้าที่ใส่ PIN) =====
create function public.approve_loan(p_loan_id bigint, p_handed_by text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_err text; v_bad text; v_l public.loans; v_n int;
begin
  if coalesce(trim(p_handed_by), '') = '' then raise exception 'กรุณาเลือกเจ้าหน้าที่ผู้ส่งมอบ'; end if;
  v_err := public.av_check_handler_pin(p_handed_by, p_pin);
  if v_err is not null then return jsonb_build_object('error', v_err); end if;

  select * into v_l from public.loans where id = p_loan_id for update;
  if not found or v_l.status <> 'pending' then raise exception 'ไม่พบคำขอ หรือคำขอนี้ดำเนินการไปแล้ว'; end if;
  perform 1 from public.assets a join public.loan_items li on li.asset_id = a.id where li.loan_id = p_loan_id for update of a;
  select string_agg(a.code || ' (' || a.status || ')', ', ') into v_bad
    from public.assets a join public.loan_items li on li.asset_id = a.id where li.loan_id = p_loan_id and a.status <> 'available';
  if v_bad is not null then raise exception 'อนุมัติไม่ได้ อุปกรณ์ไม่ว่าง: %', v_bad; end if;

  update public.loans set status = 'approved', approved_at = now(), handed_by = left(trim(p_handed_by), 120) where id = p_loan_id;
  perform set_config('app.via_rpc', 'on', true);
  update public.assets set status = 'borrowed' where id in (select asset_id from public.loan_items where loan_id = p_loan_id);
  get diagnostics v_n = row_count;
  perform set_config('app.via_rpc', 'off', true);
  -- คืนเบอร์/อีเมลให้ผู้อนุมัติใช้พิมพ์บันทึกข้อความ (ยืนยันตัวด้วย PIN แล้ว)
  return jsonb_build_object('loan_no', v_l.loan_no, 'count', v_n, 'due_date', v_l.due_date, 'phone', v_l.borrower_phone, 'email', v_l.borrower_email);
end;
$$;

-- ===== ไม่อนุมัติ (เจ้าหน้าที่ใส่ PIN) — ปล่อยอุปกรณ์ที่จองไว้ =====
create function public.reject_loan(p_loan_id bigint, p_reason text, p_handed_by text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_err text;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลที่ไม่อนุมัติ'; end if;
  v_err := public.av_check_handler_pin(p_handed_by, p_pin);
  if v_err is not null then return jsonb_build_object('error', v_err); end if;
  perform 1 from public.loans where id = p_loan_id and status = 'pending' for update;
  if not found then raise exception 'ไม่พบคำขอ หรือคำขอนี้ดำเนินการไปแล้ว'; end if;
  delete from public.loan_items where loan_id = p_loan_id;
  update public.loans set status = 'rejected', approved_at = now(), handed_by = left(trim(p_handed_by), 120),
         reject_reason = left(trim(p_reason), 300) where id = p_loan_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ===== คืน: เฉพาะรายการที่อนุมัติแล้ว =====
create or replace function public.return_assets(p_items jsonb, p_received_by text, p_place text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid; v_item jsonb; v_code text; v_condition public.return_condition;
  v_item_id bigint; v_asset_id bigint; v_count int := 0; v_damaged int := 0; v_check int := 0; v_err text;
begin
  if coalesce(trim(p_received_by), '') = '' then raise exception 'กรุณาเลือกผู้รับคืน (คืนกับใคร)'; end if;
  v_err := public.av_check_handler_pin(p_received_by, p_pin);
  if v_err is not null then return jsonb_build_object('error', v_err); end if;
  if auth.uid() is not null and public.av_is_staff() then v_uid := auth.uid(); end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'ยังไม่ได้เลือกอุปกรณ์ที่คืน'; end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'คืนได้ครั้งละไม่เกิน 100 ชิ้น'; end if;

  perform set_config('app.via_rpc', 'on', true);
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_code := upper(trim(v_item ->> 'code'));
    v_condition := coalesce(nullif(v_item ->> 'condition', ''), 'ok')::public.return_condition;
    select li.id, li.asset_id into v_item_id, v_asset_id
      from public.loan_items li join public.assets a on a.id = li.asset_id join public.loans l on l.id = li.loan_id
     where a.code = v_code and li.returned_at is null and l.status = 'approved'
     for update of li;
    if not found then raise exception 'ไม่มีรายการยืมค้างของ %', v_code; end if;
    update public.loan_items
       set returned_at = now(), return_condition = v_condition, return_note = left(nullif(trim(v_item ->> 'note'), ''), 500), received_by = v_uid,
           received_by_name = left(trim(p_received_by), 120), return_place = left(nullif(trim(p_place), ''), 200)
     where id = v_item_id;
    update public.assets set status = (case v_condition when 'ok' then 'available' when 'damaged' then 'repair' else 'check' end)::public.asset_status
     where id = v_asset_id;
    v_count := v_count + 1;
    if v_condition = 'damaged' then v_damaged := v_damaged + 1; end if;
    if v_condition = 'incomplete' then v_check := v_check + 1; end if;
  end loop;
  perform set_config('app.via_rpc', 'off', true);
  return jsonb_build_object('count', v_count, 'damaged', v_damaged, 'check', v_check);
end;
$$;

-- ยกเลิกได้เฉพาะรายการที่อนุมัติแล้ว
create or replace function public.cancel_loan(p_loan_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.av_is_admin() then raise exception 'ยกเลิกรายการได้เฉพาะผู้ดูแลระบบ' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลที่ยกเลิก'; end if;
  perform 1 from public.loans where id = p_loan_id and cancelled_at is null and status = 'approved' for update;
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

revoke execute on function public.request_loan(text, text[], text, text, date, text, text, timestamptz) from public;
revoke execute on function public.approve_loan(bigint, text, text) from public;
revoke execute on function public.reject_loan(bigint, text, text, text) from public;
grant execute on function public.request_loan(text, text[], text, text, date, text, text, timestamptz) to anon, authenticated;
grant execute on function public.approve_loan(bigint, text, text) to anon, authenticated;
grant execute on function public.reject_loan(bigint, text, text, text) to anon, authenticated;

-- ===== views =====
create or replace view public.v_outstanding with (security_invoker = false) as
select li.id as item_id, l.id as loan_id, l.loan_no, a.code as asset_code, a.name as asset_name, a.accessories,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then coalesce(l.borrower_phone, b.phone) end as phone,
       case when (select auth.role()) = 'authenticated' then l.borrower_email end as email,
       l.purpose, l.place, l.borrowed_at, l.due_date, l.handed_by,
       greatest(0, (now() at time zone 'Asia/Bangkok')::date - l.due_date) as overdue_days
from public.loan_items li
join public.loans l     on l.id = li.loan_id
join public.assets a    on a.id = li.asset_id
join public.borrowers b on b.id = l.borrower_id
where li.returned_at is null and l.status = 'approved';

create or replace view public.v_loan_history with (security_invoker = false) as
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
left join public.profiles pr on pr.id = li.received_by
where l.status = 'approved';

-- คำขอที่รออนุมัติ (หนึ่งแถวต่ออุปกรณ์)
create view public.v_pending_requests with (security_invoker = false) as
select l.id as loan_id, l.loan_no, l.requested_at, l.borrowed_at, l.due_date, l.purpose, l.place,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then l.borrower_phone end as phone,
       a.code as asset_code, a.name as asset_name, a.accessories, a.status as asset_status
from public.loans l
join public.borrowers b   on b.id = l.borrower_id
join public.loan_items li on li.loan_id = l.id
join public.assets a      on a.id = li.asset_id
where l.status = 'pending';
grant select on public.v_pending_requests to anon, authenticated;
