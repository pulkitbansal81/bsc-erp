-- v84: Pcs/Box — items in boxes, pcs entry converts (sampling → SO, voucher rows); design↔item mapping for sampling kits
alter table ws_categories add column if not exists pcs_per_box numeric;
alter table ws_items add column if not exists pcs_per_box numeric;
alter table ws_voucher_items add column if not exists pcs numeric;   -- entered pcs (display); qty hamesha box

create or replace function ws_item_ppb(p_code text) returns numeric language sql stable as $$
  select coalesce(i.pcs_per_box, c.pcs_per_box) from ws_items i left join ws_categories c on c.code = i.category_code where i.code = p_code
$$;

-- items array normalize: {pcs, pc_price} → qty (box), price (per box), unit Box, narration "N pcs · …"
create or replace function ws_items_normalize(p_items jsonb) returns jsonb language plpgsql stable as $$
declare it jsonb; out jsonb := '[]'::jsonb; ppb numeric; pcs numeric; q numeric; pr numeric; nm text; nar text;
begin
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    pcs := nullif(it->>'pcs','')::numeric;
    if pcs is not null and pcs <> 0 then
      ppb := ws_item_ppb(it->>'item_code');
      select name into nm from ws_items where code = it->>'item_code';
      if ppb is null or ppb <= 0 then raise exception '"%" ka Pcs/Box set nahi hai — Item Master mein bharo', coalesce(nm, it->>'item_code'); end if;
      q := round(pcs / ppb, 4);
      pr := case when nullif(it->>'pc_price','') is not null then round((it->>'pc_price')::numeric * ppb, 2) else coalesce((it->>'price')::numeric, 0) end;
      nar := trim(coalesce(it->>'narration',''));
      if nar !~ '\d+(\.\d+)?\s*pcs?' then nar := regexp_replace(pcs::text, '\.?0+$', '') || ' pcs' || case when nar <> '' then ' · ' || nar else '' end; end if;
      it := it || jsonb_build_object('qty', q, 'price', pr, 'unit', 'Box', 'pcs', pcs, 'narration', nar);
    end if;
    out := out || it;
  end loop;
  return out;
end $$;

create or replace function ws_post_voucher(p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t text := upper(coalesce(p_v->>'vtype','')); pref text; vno_ text; it jsonb;
  itotal numeric := 0; gt numeric; sgn int;
  pc text := coalesce(p_v->>'party_code',''); pn text := ''; inm text; n int := 0; dpct numeric := 0; damt numeric := 0;
begin
  p_items := ws_items_normalize(p_items);
  perform pg_advisory_xact_lock(hashtext('ws_post'));
  pref := case t when 'PURCHASE' then 'PV' when 'SALE' then 'SV' when 'SRETURN' then 'SR'
                 when 'HOLD' then 'HO' when 'OPENING' then 'OP' else null end;
  if pref is null then raise exception 'Voucher type galat: %', t; end if;
  if t <> 'OPENING' then
    select name into pn from ws_parties where code = pc and status = 'Active';
    if pn is null then raise exception 'Party nahi mili — pehle Party Master mein add karo'; end if;
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <> 0 then n := n + 1; itotal := itotal + coalesce((it->>'qty')::numeric,0) * coalesce((it->>'price')::numeric,0); end if;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek item chahiye'; end if;
  sgn := case when t = 'SRETURN' then -1 else 1 end;
  dpct := greatest(0, least(100, coalesce((p_v->>'disc_pct')::numeric,0))); damt := round(itotal * dpct / 100, 2);
  gt := itotal - damt + sgn * (coalesce((p_v->>'cartage')::numeric,0) + coalesce((p_v->>'unloading')::numeric,0));
  vno_ := ws_next_no(pref);
  insert into ws_vouchers(vno, vtype, vdate, party_code, party_name, cartage, unloading, items_total, grand_total,
                          delivery_address, delivery_phone, driver, notes, status, created_by,
                          src_est, customer_name, customer_phone, retail_discount, disc_pct, disc_amt, delivery_type)
  values (vno_, t, coalesce((p_v->>'vdate')::date, current_date), pc, coalesce(pn,''),
          coalesce((p_v->>'cartage')::numeric,0), coalesce((p_v->>'unloading')::numeric,0), itotal, gt,
          coalesce(p_v->>'delivery_address',''), coalesce(p_v->>'delivery_phone',''), coalesce(p_v->>'driver',''), coalesce(p_v->>'notes',''),
          case when t = 'HOLD' then 'Open' else 'Active' end, coalesce(p_v->>'created_by',''),
          coalesce(p_v->>'src_est',''), coalesce(p_v->>'customer_name',''), coalesce(p_v->>'customer_phone',''), coalesce((p_v->>'retail_discount')::numeric,0), dpct, damt, coalesce(p_v->>'delivery_type',''));
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) = 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount, unit, retail_price, narration, pcs)
    values (vno_, it->>'item_code', inm, coalesce(it->>'warehouse_code',''), trim(coalesce(it->>'batch','')),
            (it->>'qty')::numeric, coalesce((it->>'price')::numeric,0),
            (it->>'qty')::numeric * coalesce((it->>'price')::numeric,0), coalesce(nullif(it->>'unit',''),'Box'),
            coalesce((it->>'retail_price')::numeric,0), trim(coalesce(it->>'narration','')), nullif(it->>'pcs','')::numeric);
  end loop;
  return jsonb_build_object('vno', vno_, 'items_total', itotal, 'grand_total', gt, 'party_name', coalesce(pn,''));
end $$;

create or replace function ws_edit_voucher(p_vno text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  st text; t text; it jsonb; itotal numeric := 0; gt numeric; sgn int;
  pc text := coalesce(p_v->>'party_code',''); pn text := ''; inm text; n int := 0; dpct numeric := 0; damt numeric := 0;
begin
  p_items := ws_items_normalize(p_items);
  perform pg_advisory_xact_lock(hashtext('ws_post'));
  select status, vtype into st, t from ws_vouchers where vno = p_vno;
  if st is null then raise exception 'Voucher nahi mila: %', p_vno; end if;
  if st not in ('Active','Open') then raise exception 'Ye voucher % hai — edit nahi ho sakta', st; end if;
  if t <> 'OPENING' then
    select name into pn from ws_parties where code = pc and status = 'Active';
    if pn is null then raise exception 'Party nahi mili'; end if;
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <> 0 then n := n + 1; itotal := itotal + coalesce((it->>'qty')::numeric,0) * coalesce((it->>'price')::numeric,0); end if;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek item chahiye'; end if;
  sgn := case when t = 'SRETURN' then -1 else 1 end;
  dpct := greatest(0, least(100, coalesce((p_v->>'disc_pct')::numeric,0))); damt := round(itotal * dpct / 100, 2);
  gt := itotal - damt + sgn * (coalesce((p_v->>'cartage')::numeric,0) + coalesce((p_v->>'unloading')::numeric,0));
  update ws_vouchers set
    vdate = coalesce((p_v->>'vdate')::date, vdate), party_code = pc, party_name = coalesce(pn, party_name),
    cartage = coalesce((p_v->>'cartage')::numeric,0), unloading = coalesce((p_v->>'unloading')::numeric,0),
    items_total = itotal, grand_total = gt, disc_pct = dpct, disc_amt = damt,
    delivery_address = coalesce(p_v->>'delivery_address',''), delivery_phone = coalesce(p_v->>'delivery_phone',''),
    driver = coalesce(p_v->>'driver',''), notes = coalesce(p_v->>'notes',''),
    customer_name = coalesce(p_v->>'customer_name', customer_name), customer_phone = coalesce(p_v->>'customer_phone', customer_phone),
    retail_discount = coalesce((p_v->>'retail_discount')::numeric, retail_discount),
    delivery_type = coalesce(p_v->>'delivery_type', delivery_type)
  where vno = p_vno;
  delete from ws_voucher_items where vno = p_vno;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) = 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount, unit, retail_price, narration, pcs)
    values (p_vno, it->>'item_code', inm, coalesce(it->>'warehouse_code',''), trim(coalesce(it->>'batch','')),
            (it->>'qty')::numeric, coalesce((it->>'price')::numeric,0),
            (it->>'qty')::numeric * coalesce((it->>'price')::numeric,0), coalesce(nullif(it->>'unit',''),'Box'),
            coalesce((it->>'retail_price')::numeric,0), trim(coalesce(it->>'narration','')), nullif(it->>'pcs','')::numeric);
  end loop;
  return jsonb_build_object('vno', p_vno, 'items_total', itotal, 'grand_total', gt);
end $$;


-- sampling kit design ↔ wholesale item (self-learning mapping)
create table if not exists ws_samp_map (
  category text not null, design text not null, item_code text not null,
  updated_by text not null default '', updated_at timestamptz not null default now(),
  primary key (category, design)
);
create or replace function ws_samp_map_all() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('category', m.category, 'design', m.design, 'item_code', m.item_code, 'item_name', i.name, 'by', m.updated_by, 'at', m.updated_at) order by m.category, m.design), '[]'::jsonb)
  from ws_samp_map m left join ws_items i on i.code = m.item_code
$$;
create or replace function ws_samp_map_set(p_rows jsonb, p_by text) returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if coalesce(trim(r->>'design'),'') = '' then continue; end if;
    if coalesce(trim(r->>'item_code'),'') = '' then
      delete from ws_samp_map where category = coalesce(r->>'category','') and design = trim(r->>'design');
    else
      if not exists (select 1 from ws_items where code = r->>'item_code') then raise exception 'Item % nahi mila', r->>'item_code'; end if;
      insert into ws_samp_map(category, design, item_code, updated_by) values (coalesce(r->>'category',''), trim(r->>'design'), r->>'item_code', coalesce(p_by,''))
      on conflict (category, design) do update set item_code = excluded.item_code, updated_by = excluded.updated_by, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('n', n);
end $$;

create or replace function ws_ppb_set(p_kind text, p_code text, p_ppb numeric, p_by text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_kind = 'cat' then update ws_categories set pcs_per_box = nullif(p_ppb,0) where code = p_code;
  else update ws_items set pcs_per_box = nullif(p_ppb,0) where code = p_code; end if;
  if not found then raise exception 'Nahi mila: %', p_code; end if;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'ppb-set', p_kind || ':' || p_code, coalesce(p_ppb::text,''));
  return jsonb_build_object('ok', true);
end $$;

-- sampling → SO v2: client resolved items {item_code | name, pcs, pc_price, design, category, narration}; mapping save
create or replace function ws_so_from_sampling(p_samp text, p_party text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ex record; it jsonb; items2 jsonb := '[]'::jsonb; wh text; v2 jsonb; res jsonb; byn text := coalesce(p_v->>'created_by',''); maps jsonb := '[]'::jsonb; icode text;
begin
  if coalesce(trim(p_samp),'') = '' then raise exception 'Sampling ID khali'; end if;
  select vno, status into ex from ws_vouchers where src_est = p_samp and vtype = 'HOLD' and status in ('Open','Converted') order by created_at desc limit 1;
  if ex.vno is not null then return jsonb_build_object('vno', ex.vno, 'existing', true, 'status', ex.status); end if;
  if not exists (select 1 from ws_parties p where p.code = p_party and p.status = 'Active') then raise exception 'Dealer nahi mila — Party Master mein add karo'; end if;
  select w.code into wh from ws_warehouses w order by w.created_at limit 1;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'pcs')::numeric,0) <= 0 then continue; end if;
    icode := nullif(trim(coalesce(it->>'item_code','')),'');
    if icode is null then
      if coalesce(trim(it->>'name'),'') = '' then continue; end if;
      icode := (ws_special_item(trim(it->>'name'), '', byn))->>'code';
    end if;
    if not exists (select 1 from ws_items i where i.code = icode) then raise exception 'Item % nahi mila', icode; end if;
    if coalesce((it->>'ppb')::numeric,0) > 0 then update ws_items i set pcs_per_box = (it->>'ppb')::numeric where i.code = icode and i.pcs_per_box is null; end if;  -- resolve screen se pcs/box
    items2 := items2 || jsonb_build_object('item_code', icode, 'pcs', (it->>'pcs')::numeric, 'pc_price', coalesce((it->>'pc_price')::numeric,0),
                                           'warehouse_code', coalesce(wh,''), 'batch', '', 'narration', coalesce(it->>'narration',''));
    if coalesce(trim(it->>'design'),'') <> '' then maps := maps || jsonb_build_object('category', coalesce(it->>'category',''), 'design', it->>'design', 'item_code', icode); end if;
  end loop;
  if jsonb_array_length(items2) = 0 then raise exception 'Koi item nahi'; end if;
  perform ws_samp_map_set(maps, byn);
  v2 := coalesce(p_v,'{}'::jsonb) || jsonb_build_object('vtype','HOLD','party_code',p_party,'src_est',p_samp,'cartage',0,'unloading',0,
          'notes', 'Sampling sheet ' || p_samp || case when coalesce(p_v->>'notes','') <> '' then ' · ' || (p_v->>'notes') else '' end,
          'delivery_type', coalesce(nullif(p_v->>'delivery_type',''),'Delivery'));
  res := ws_post_voucher(v2, items2);
  return res || jsonb_build_object('existing', false);
end $$;

create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'cat', i.category_code, 'sp1', i.sp1, 'sp2', i.sp2, 'special', i.special, 'unit', i.unit, 'review', i.review, 'ppb', coalesce(i.pcs_per_box, c.pcs_per_box)) order by i.name), '[]'::jsonb)
  from ws_items i left join ws_categories c on c.code = i.category_code where i.status <> 'Inactive';
$$;
