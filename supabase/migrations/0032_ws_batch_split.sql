-- v66: Admin batch split — existing stock ko batches mein todna (balanced OPENING voucher: − from batch, + new batches)
create or replace function ws_batch_split(p jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it ws_items; wh text; fb text; tot numeric := 0; avail numeric; s jsonb; vn text; pr numeric; txt text := '';
begin
  select * into it from ws_items where code = p->>'item_code';
  if it.code is null then raise exception 'Item nahi mila'; end if;
  wh := coalesce(p->>'warehouse_code',''); fb := coalesce(p->>'from_batch','');
  if jsonb_typeof(p->'splits') <> 'array' or jsonb_array_length(p->'splits') = 0 then raise exception 'Kam se kam ek batch likho'; end if;
  for s in select * from jsonb_array_elements(p->'splits') loop
    if coalesce(trim(s->>'batch'),'') = '' then raise exception 'Batch naam khali hai'; end if;
    if trim(s->>'batch') = fb then raise exception 'Nayi batch purani batch "%" jaisi nahi ho sakti', fb; end if;
    if coalesce((s->>'qty')::numeric,0) <= 0 then raise exception 'Batch % ki qty likho', s->>'batch'; end if;
    tot := tot + (s->>'qty')::numeric;
    txt := txt || trim(s->>'batch') || '=' || (s->>'qty') || ', ';
  end loop;
  select coalesce(sum(case when v.vtype in ('PURCHASE','OPENING','SRETURN') then vi.qty when v.vtype = 'SALE' then -vi.qty
                           when v.vtype = 'HOLD' and v.status = 'Open' then -vi.qty else 0 end),0)
    into avail
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
   where vi.item_code = it.code and vi.warehouse_code = wh and vi.batch = fb and v.status in ('Active','Open');
  if tot > avail + 0.0001 then raise exception 'Batch "%" mein sirf % stock hai, % nahi tod sakte', coalesce(nullif(fb,''),'(no batch)'), avail, tot; end if;
  select coalesce(max(price),0) into pr from ws_voucher_items where item_code = it.code and batch = fb and warehouse_code = wh and price > 0;
  vn := ws_next_no('OP');
  insert into ws_vouchers(vno, vtype, vdate, status, created_by, notes)
  values (vn, 'OPENING', coalesce((p->>'vdate')::date, current_date), 'Active', coalesce(p_by,''), 'Batch split: ' || coalesce(nullif(fb,''),'(no batch)') || ' → ' || rtrim(txt, ', '));
  insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount) values (vn, it.code, it.name, wh, fb, -tot, pr, 0);
  insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount)
  select vn, it.code, it.name, wh, trim(e.value->>'batch'), (e.value->>'qty')::numeric, pr, 0 from jsonb_array_elements(p->'splits') e;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'batch-split', vn, it.code || ' ' || wh || ' ' || fb || ' → ' || rtrim(txt, ', '));
  return jsonb_build_object('vno', vn, 'moved', tot);
end $$;

-- item ledger: notes bhi (frontend 'Batch split' label ke liye)
create or replace function ws_item_ledger(p_item text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x.vdate, x.created_at), '[]'::jsonb) from (
    select v.vno, v.vtype, v.vdate, v.party_name, v.status, v.created_at, v.notes,
           vi.warehouse_code, vi.batch, vi.qty, vi.price,
           case when v.vtype in ('PURCHASE','OPENING','SRETURN') then vi.qty
                when v.vtype = 'SALE' then -vi.qty
                when v.vtype = 'HOLD' and v.status = 'Open' then -vi.qty
                else 0 end as delta
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
    where vi.item_code = p_item and v.status in ('Active','Open')
  ) x
$$;
