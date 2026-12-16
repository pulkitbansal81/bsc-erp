-- v68: batch split edit — purana split voucher cancel + naya; baad mein koi batch negative na ho
create or replace function ws_batch_split(p jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it ws_items; wh text; fb text; tot numeric := 0; s jsonb; vn text; pr numeric; txt text := ''; rep text; neg record;
begin
  select * into it from ws_items where code = p->>'item_code';
  if it.code is null then raise exception 'Item nahi mila'; end if;
  wh := coalesce(p->>'warehouse_code',''); fb := coalesce(p->>'from_batch',''); rep := nullif(trim(coalesce(p->>'replace_vno','')),'');
  if jsonb_typeof(p->'splits') <> 'array' or jsonb_array_length(p->'splits') = 0 then raise exception 'Kam se kam ek batch likho'; end if;
  for s in select * from jsonb_array_elements(p->'splits') loop
    if coalesce(trim(s->>'batch'),'') = '' then raise exception 'Batch naam khali hai'; end if;
    if trim(s->>'batch') = fb then raise exception 'Nayi batch purani batch "%" jaisi nahi ho sakti', fb; end if;
    if coalesce((s->>'qty')::numeric,0) <= 0 then raise exception 'Batch % ki qty likho', s->>'batch'; end if;
    tot := tot + (s->>'qty')::numeric;
    txt := txt || trim(s->>'batch') || '=' || (s->>'qty') || ', ';
  end loop;
  if rep is not null then
    if not exists (select 1 from ws_vouchers where vno = rep and vtype = 'OPENING' and status = 'Active' and notes like 'Batch split:%') then raise exception 'Purana split % nahi mila ya pehle hi cancel hai', rep; end if;
    update ws_vouchers set status = 'Cancelled', cancelled_by = coalesce(p_by,''), notes = notes || ' (edited)' where vno = rep;
  end if;
  select coalesce(max(price),0) into pr from ws_voucher_items where item_code = it.code and batch = fb and warehouse_code = wh and price > 0;
  vn := ws_next_no('OP');
  insert into ws_vouchers(vno, vtype, vdate, status, created_by, notes)
  values (vn, 'OPENING', coalesce((p->>'vdate')::date, current_date), 'Active', coalesce(p_by,''), 'Batch split: ' || coalesce(nullif(fb,''),'(no batch)') || ' → ' || rtrim(txt, ', '));
  insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount) values (vn, it.code, it.name, wh, fb, -tot, pr, 0);
  insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount)
  select vn, it.code, it.name, wh, trim(e.value->>'batch'), (e.value->>'qty')::numeric, pr, 0 from jsonb_array_elements(p->'splits') e;
  -- koi bhi batch negative na ho (purane split se bani batch mein sale ho chuki ho to bhi)
  select vi.batch, sum(case when v.vtype in ('PURCHASE','OPENING','SRETURN') then vi.qty when v.vtype = 'SALE' then -vi.qty
                            when v.vtype = 'HOLD' and v.status = 'Open' then -vi.qty else 0 end) as q
    into neg
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
   where vi.item_code = it.code and vi.warehouse_code = wh and v.status in ('Active','Open')
   group by vi.batch having sum(case when v.vtype in ('PURCHASE','OPENING','SRETURN') then vi.qty when v.vtype = 'SALE' then -vi.qty
                                     when v.vtype = 'HOLD' and v.status = 'Open' then -vi.qty else 0 end) < -0.0001
   order by 2 limit 1;
  if neg.batch is not null then raise exception 'Batch "%" ka stock % ho jayega (negative) — qty kam karo', coalesce(nullif(neg.batch,''),'(no batch)'), neg.q; end if;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), case when rep is null then 'batch-split' else 'batch-split-edit' end, vn, it.code || ' ' || wh || ' ' || fb || ' → ' || rtrim(txt, ', ') || coalesce(' (replaces ' || rep || ')',''));
  return jsonb_build_object('vno', vn, 'moved', tot, 'replaced', rep);
end $$;
