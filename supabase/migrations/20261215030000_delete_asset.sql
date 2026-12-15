-- ลบครุภัณฑ์ (ผู้ดูแลเท่านั้น) — ลบได้เฉพาะที่ไม่เคยมีการยืม/ขอยืม เพื่อรักษาประวัติ
create function public.delete_asset(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if not public.av_is_admin() then raise exception 'ต้องเป็นผู้ดูแลระบบ'; end if;
  select code into v_code from public.assets where id = p_id for update;
  if not found then return jsonb_build_object('error', 'ไม่พบครุภัณฑ์'); end if;
  if exists (select 1 from public.loan_items where asset_id = p_id) then
    return jsonb_build_object('error', v_code || ' มีประวัติการยืมแล้ว ลบไม่ได้ (เพื่อเก็บประวัติ) ให้เปลี่ยนสถานะเป็น "จำหน่ายแล้ว" แทน');
  end if;
  delete from public.assets where id = p_id;
  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;
revoke execute on function public.delete_asset(bigint) from public, anon;
grant execute on function public.delete_asset(bigint) to authenticated;
