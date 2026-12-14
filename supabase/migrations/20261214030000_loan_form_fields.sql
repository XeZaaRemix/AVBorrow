-- แบบฟอร์มยืม-คืนตามที่งานกำหนด
-- ยืม: เบอร์โทร, อีเมล, วันเวลายืม, รับอุปกรณ์กับใคร · คืน: คืนกับใคร, สถานที่คืน (วันเวลาคืนบันทึกอัตโนมัติ)

alter table public.loans
  add column borrower_phone text check (length(borrower_phone) <= 30),
  add column borrower_email text check (length(borrower_email) <= 120),
  add column handed_by      text check (length(handed_by) <= 120);
alter table public.loan_items
  add column received_by_name text check (length(received_by_name) <= 120),
  add column return_place     text check (length(return_place) <= 200);

drop function public.borrow_assets(text, text[], text, text, date);
create function public.borrow_assets(
  p_borrower_code text, p_asset_codes text[], p_purpose text, p_place text, p_due_date date,
  p_phone text, p_email text, p_borrowed_at timestamptz, p_handed_by text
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
begin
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
  if coalesce(trim(p_handed_by), '') = '' then raise exception 'กรุณาระบุชื่อผู้ส่งมอบอุปกรณ์ (รับอุปกรณ์กับใคร)'; end if;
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

-- p_items = [{"code":"AV-001","condition":"ok","note":""}] · p_received_by = คืนกับใคร · p_place = สถานที่คืน
drop function public.return_assets(jsonb);
create function public.return_assets(p_items jsonb, p_received_by text, p_place text) returns jsonb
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
begin
  if auth.uid() is not null and public.av_is_staff() then
    v_uid := auth.uid();
    insert into public.profiles (id, full_name, role, active)
    values (v_uid, coalesce(auth.jwt() ->> 'email', ''), 'admin', true)
    on conflict (id) do nothing;
  end if;

  if coalesce(trim(p_received_by), '') = '' then raise exception 'กรุณาระบุชื่อผู้รับคืน (คืนกับใคร)'; end if;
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

grant execute on function public.borrow_assets(text, text[], text, text, date, text, text, timestamptz, text) to anon, authenticated;
grant execute on function public.return_assets(jsonb, text, text) to anon, authenticated;

-- view: เพิ่มช่องใหม่ (เบอร์โทร/อีเมลแสดงเฉพาะผู้ที่ล็อกอิน)
drop view public.v_outstanding;
create view public.v_outstanding with (security_invoker = false) as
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
where li.returned_at is null;

drop view public.v_loan_history;
create view public.v_loan_history with (security_invoker = false) as
select li.id as item_id, l.loan_no, l.borrowed_at, l.due_date,
       b.code as borrower_code, b.full_name as borrower_name, b.type as borrower_type,
       case when (select auth.role()) = 'authenticated' then l.borrower_phone end as phone,
       case when (select auth.role()) = 'authenticated' then l.borrower_email end as email,
       a.code as asset_code, a.name as asset_name, l.purpose, l.place,
       li.returned_at, li.return_condition, li.return_note, li.return_place,
       coalesce(l.handed_by, pb.full_name) as lent_by,
       coalesce(li.received_by_name, pr.full_name) as received_by
from public.loan_items li
join public.loans l      on l.id = li.loan_id
join public.assets a     on a.id = li.asset_id
join public.borrowers b  on b.id = l.borrower_id
left join public.profiles pb on pb.id = l.created_by
left join public.profiles pr on pr.id = li.received_by;

grant select on public.v_outstanding, public.v_loan_history to anon, authenticated;
