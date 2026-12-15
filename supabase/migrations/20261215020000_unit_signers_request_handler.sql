-- หน่วยนับของครุภัณฑ์, รายชื่อผู้ลงนามจากระบบหนังสือเรียน, "รับอุปกรณ์กับใคร" ตอนยื่นคำขอ

alter table public.assets add column unit text not null default 'เครื่อง' check (length(unit) between 1 and 30);

-- ผู้ลงนาม (ใช้ค่าร่วมกับระบบหนังสือเรียน app_settings.signer_positions) เปิดเฉพาะ 2 ช่องที่ใช้ในบันทึกข้อความ
create view public.v_av_signers with (security_invoker = false) as
select value ->> 'director' as director, value ->> 'vice_academic' as vice_academic
from public.app_settings where key = 'signer_positions';
grant select on public.v_av_signers to anon, authenticated;

drop function public.request_loan(text, text[], text, text, date, text, text, timestamptz);
create function public.request_loan(
  p_borrower_code text, p_asset_codes text[], p_purpose text, p_place text, p_due_date date,
  p_phone text, p_email text, p_borrowed_at timestamptz, p_handed_by text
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
  if not exists (select 1 from public.av_handlers where full_name = trim(coalesce(p_handed_by, '')) and active) then
    raise exception 'กรุณาเลือก รับอุปกรณ์กับใคร';
  end if;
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
  insert into public.loans (id, loan_no, borrower_id, purpose, place, due_date, borrowed_at, borrower_phone, borrower_email, status, requested_at, handed_by)
  values (v_loan_id, v_loan_no, v_borrower_id, left(trim(p_purpose), 300), left(nullif(trim(p_place), ''), 200), p_due_date, v_at,
          trim(p_phone), nullif(trim(p_email), ''), 'pending', v_now, left(trim(p_handed_by), 120));
  insert into public.loan_items (loan_id, asset_id) select v_loan_id, a.id from public.assets a where a.code = any (v_codes);
  return jsonb_build_object('loan_id', v_loan_id, 'loan_no', v_loan_no, 'due_date', p_due_date, 'count', cardinality(v_codes));
end;
$$;
revoke execute on function public.request_loan(text, text[], text, text, date, text, text, timestamptz, text) from public;
grant execute on function public.request_loan(text, text[], text, text, date, text, text, timestamptz, text) to anon, authenticated;

create or replace view public.v_outstanding with (security_invoker = false) as
select li.id as item_id, l.id as loan_id, l.loan_no, a.code as asset_code, a.name as asset_name, a.accessories,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then coalesce(l.borrower_phone, b.phone) end as phone,
       case when (select auth.role()) = 'authenticated' then l.borrower_email end as email,
       l.purpose, l.place, l.borrowed_at, l.due_date, l.handed_by,
       greatest(0, (now() at time zone 'Asia/Bangkok')::date - l.due_date) as overdue_days,
       a.unit
from public.loan_items li
join public.loans l     on l.id = li.loan_id
join public.assets a    on a.id = li.asset_id
join public.borrowers b on b.id = l.borrower_id
where li.returned_at is null and l.status = 'approved';

create or replace view public.v_pending_requests with (security_invoker = false) as
select l.id as loan_id, l.loan_no, l.requested_at, l.borrowed_at, l.due_date, l.purpose, l.place,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then l.borrower_phone end as phone,
       a.code as asset_code, a.name as asset_name, a.accessories, a.status as asset_status,
       l.handed_by, a.unit
from public.loans l
join public.borrowers b   on b.id = l.borrower_id
join public.loan_items li on li.loan_id = l.id
join public.assets a      on a.id = li.asset_id
where l.status = 'pending';
