-- สถานะใหม่ "เสีย / ชำรุด" และคืนแบบชำรุด -> สถานะ damaged (เดิม repair)
alter type public.asset_status add value if not exists 'damaged' after 'borrowed';
do $m$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'return_assets' and p.pronamespace = 'public'::regnamespace;
  if position('when ''damaged'' then ''repair''' in d) = 0 then raise exception 'pattern not found'; end if;
  execute replace(d, 'when ''damaged'' then ''repair''', 'when ''damaged'' then ''damaged''');
end $m$;
