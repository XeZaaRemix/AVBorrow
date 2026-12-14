-- เมนูหลัก (ยืม, คืน, ค้างคืน, ประวัติ, ค้นหา) ใช้ได้โดยไม่ต้องล็อกอิน
-- ล็อกอินเฉพาะเมนูผู้ดูแล · เบอร์โทรผู้ยืมแสดงเฉพาะผู้ที่ล็อกอินแล้ว

-- ใบยืมที่ทำโดยไม่ล็อกอินไม่มีผู้บันทึก
alter table public.loans alter column created_by drop not null;

-- อ่านได้โดยไม่ล็อกอิน
create policy assets_select_anon on public.assets for select to anon using (true);
create policy borrowers_select_anon on public.borrowers for select to anon using (active);
grant select on public.assets to anon;
grant select (id, code, full_name, type, department, active) on public.borrowers to anon;

-- view อ่านในนามเจ้าของ (ไม่ผ่าน RLS ของผู้เรียก) แล้วซ่อนเบอร์โทรจากผู้ที่ไม่ได้ล็อกอิน
create or replace view public.v_assets_current with (security_invoker = false) as
select a.*, li.id as open_item_id, l.loan_no, l.borrowed_at, l.due_date, l.purpose,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then b.phone end as borrower_phone,
       greatest(0, (now() at time zone 'Asia/Bangkok')::date - l.due_date) as overdue_days
from public.assets a
left join public.loan_items li on li.asset_id = a.id and li.returned_at is null
left join public.loans l       on l.id = li.loan_id
left join public.borrowers b   on b.id = l.borrower_id;

create or replace view public.v_outstanding with (security_invoker = false) as
select li.id as item_id, l.loan_no, a.code as asset_code, a.name as asset_name,
       b.code as borrower_code, b.full_name as borrower_name,
       case when (select auth.role()) = 'authenticated' then b.phone end as phone,
       l.purpose, l.place, l.borrowed_at, l.due_date,
       greatest(0, (now() at time zone 'Asia/Bangkok')::date - l.due_date) as overdue_days
from public.loan_items li
join public.loans l     on l.id = li.loan_id
join public.assets a    on a.id = li.asset_id
join public.borrowers b on b.id = l.borrower_id
where li.returned_at is null;

alter view public.v_loan_history set (security_invoker = false);

grant select on public.v_assets_current, public.v_outstanding, public.v_loan_history to anon, authenticated;

-- ยืม: ไม่ต้องล็อกอิน ถ้าล็อกอินอยู่จะบันทึกชื่อผู้ทำรายการ
create or replace function public.borrow_assets(
  p_borrower_code text, p_asset_codes text[], p_purpose text, p_place text, p_due_date date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today       date := (now() at time zone 'Asia/Bangkok')::date;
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

  if coalesce(trim(p_purpose), '') = '' then
    raise exception 'กรุณาระบุงาน/วัตถุประสงค์ที่ยืมไปใช้';
  end if;
  if p_due_date is null or p_due_date < v_today then
    raise exception 'กำหนดวันคืนต้องไม่ก่อนวันนี้';
  end if;

  select id into v_borrower_id from public.borrowers where code = upper(trim(p_borrower_code)) and active;
  if not found then
    raise exception 'ไม่พบรหัสผู้ยืม "%"', p_borrower_code;
  end if;

  select array_agg(distinct upper(trim(c))) into v_codes from unnest(p_asset_codes) as c where trim(c) <> '';
  if v_codes is null then
    raise exception 'ยังไม่ได้ใส่เลขครุภัณฑ์';
  end if;
  if cardinality(v_codes) > 30 then
    raise exception 'ยืมได้ครั้งละไม่เกิน 30 ชิ้น';
  end if;

  perform 1 from public.assets where code = any (v_codes) for update;

  select string_agg(c, ', ') into v_bad from unnest(v_codes) as c
  where not exists (select 1 from public.assets a where a.code = c);
  if v_bad is not null then
    raise exception 'ไม่พบเลขครุภัณฑ์: %', v_bad;
  end if;

  select string_agg(a.code || ' (' || a.status || ')', ', ') into v_bad
  from public.assets a where a.code = any (v_codes) and a.status <> 'available';
  if v_bad is not null then
    raise exception 'ยืมไม่ได้: %', v_bad;
  end if;

  v_loan_id := nextval(pg_get_serial_sequence('public.loans', 'id'));
  v_loan_no := 'L' || to_char(now() at time zone 'Asia/Bangkok', 'YYMMDD') || '-' || v_loan_id;

  insert into public.loans (id, loan_no, borrower_id, purpose, place, due_date, created_by)
  values (v_loan_id, v_loan_no, v_borrower_id, trim(p_purpose), nullif(trim(p_place), ''), p_due_date, v_uid);

  insert into public.loan_items (loan_id, asset_id)
  select v_loan_id, a.id from public.assets a where a.code = any (v_codes);

  perform set_config('app.via_rpc', 'on', true);
  update public.assets set status = 'borrowed' where code = any (v_codes);
  perform set_config('app.via_rpc', 'off', true);

  return jsonb_build_object('loan_id', v_loan_id, 'loan_no', v_loan_no, 'due_date', p_due_date, 'count', cardinality(v_codes));
end;
$$;

-- คืน: ไม่ต้องล็อกอิน
create or replace function public.return_assets(p_items jsonb) returns jsonb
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

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ยังไม่ได้ใส่เลขครุภัณฑ์';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'คืนได้ครั้งละไม่เกิน 100 ชิ้น';
  end if;

  perform set_config('app.via_rpc', 'on', true);
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_code := upper(trim(v_item ->> 'code'));
    v_condition := coalesce(nullif(v_item ->> 'condition', ''), 'ok')::public.return_condition;

    select li.id, li.asset_id into v_item_id, v_asset_id
    from public.loan_items li join public.assets a on a.id = li.asset_id
    where a.code = v_code and li.returned_at is null
    for update of li;
    if not found then
      raise exception 'ไม่มีรายการยืมค้างของ %', v_code;
    end if;

    update public.loan_items
       set returned_at = now(), return_condition = v_condition,
           return_note = left(nullif(trim(v_item ->> 'note'), ''), 500), received_by = v_uid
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

grant execute on function public.borrow_assets(text, text[], text, text, date) to anon, authenticated;
grant execute on function public.return_assets(jsonb) to anon, authenticated;
