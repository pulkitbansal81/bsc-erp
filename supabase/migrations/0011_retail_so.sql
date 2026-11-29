-- v48: Retail estimate → Wholesale Sales Order (HOLD) integration
--  • estimate ke items wholesale item master se; estimate save par dealer "BS, CL"/"BS, HR" ka SO auto banta hai
--  • SO par customer naam/phone, retail rate (per line), retail discount, src_est (estimate id) rakha jata hai
--  • Dispatcher SO → Sale Challan convert karta hai (retail fields saath chalte hain)
--  • "Spl item": retail se quick-create (special=true) → Admin baad mein purchase price bhare

alter table ws_vouchers add column if not exists src_est text not null default '';
alter table ws_vouchers add column if not exists customer_name text not null default '';
alter table ws_vouchers add column if not exists customer_phone text not null default '';
alter table ws_vouchers add column if not exists retail_discount numeric not null default 0;
alter table ws_voucher_items add column if not exists retail_price numeric not null default 0;
alter table ws_items add column if not exists special boolean not null default false;
create index if not exists ws_vouchers_src_est_idx on ws_vouchers (src_est) where src_est <> '';

-- post: retail fields carry
create or replace function ws_post_voucher(p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t text := upper(coalesce(p_v->>'vtype','')); pref text; vno_ text; it jsonb;
  itotal numeric := 0; gt numeric; sgn int;
  pc text := coalesce(p_v->>'party_code',''); pn text := ''; inm text; n int := 0;
begin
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
  gt := itotal + sgn * (coalesce((p_v->>'cartage')::numeric,0) + coalesce((p_v->>'unloading')::numeric,0));
  vno_ := ws_next_no(pref);
  insert into ws_vouchers(vno, vtype, vdate, party_code, party_name, cartage, unloading, items_total, grand_total,
                          delivery_address, delivery_phone, driver, notes, status, created_by,
                          src_est, customer_name, customer_phone, retail_discount)
  values (vno_, t, coalesce((p_v->>'vdate')::date, current_date), pc, coalesce(pn,''),
          coalesce((p_v->>'cartage')::numeric,0), coalesce((p_v->>'unloading')::numeric,0), itotal, gt,
          coalesce(p_v->>'delivery_address',''), coalesce(p_v->>'delivery_phone',''), coalesce(p_v->>'driver',''), coalesce(p_v->>'notes',''),
          case when t = 'HOLD' then 'Open' else 'Active' end, coalesce(p_v->>'created_by',''),
          coalesce(p_v->>'src_est',''), coalesce(p_v->>'customer_name',''), coalesce(p_v->>'customer_phone',''), coalesce((p_v->>'retail_discount')::numeric,0));
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) = 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount, unit, retail_price)
    values (vno_, it->>'item_code', inm, coalesce(it->>'warehouse_code',''), trim(coalesce(it->>'batch','')),
            (it->>'qty')::numeric, coalesce((it->>'price')::numeric,0),
            (it->>'qty')::numeric * coalesce((it->>'price')::numeric,0), coalesce(nullif(it->>'unit',''),'Box'),
            coalesce((it->>'retail_price')::numeric,0));
  end loop;
  return jsonb_build_object('vno', vno_, 'items_total', itotal, 'grand_total', gt, 'party_name', coalesce(pn,''));
end $$;

create or replace function ws_edit_voucher(p_vno text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  st text; t text; it jsonb; itotal numeric := 0; gt numeric; sgn int;
  pc text := coalesce(p_v->>'party_code',''); pn text := ''; inm text; n int := 0;
begin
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
  gt := itotal + sgn * (coalesce((p_v->>'cartage')::numeric,0) + coalesce((p_v->>'unloading')::numeric,0));
  update ws_vouchers set
    vdate = coalesce((p_v->>'vdate')::date, vdate), party_code = pc, party_name = coalesce(pn, party_name),
    cartage = coalesce((p_v->>'cartage')::numeric,0), unloading = coalesce((p_v->>'unloading')::numeric,0),
    items_total = itotal, grand_total = gt,
    delivery_address = coalesce(p_v->>'delivery_address',''), delivery_phone = coalesce(p_v->>'delivery_phone',''),
    driver = coalesce(p_v->>'driver',''), notes = coalesce(p_v->>'notes',''),
    customer_name = coalesce(p_v->>'customer_name', customer_name), customer_phone = coalesce(p_v->>'customer_phone', customer_phone),
    retail_discount = coalesce((p_v->>'retail_discount')::numeric, retail_discount)
  where vno = p_vno;
  delete from ws_voucher_items where vno = p_vno;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) = 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_voucher_items(vno, item_code, item_name, warehouse_code, batch, qty, price, amount, unit, retail_price)
    values (p_vno, it->>'item_code', inm, coalesce(it->>'warehouse_code',''), trim(coalesce(it->>'batch','')),
            (it->>'qty')::numeric, coalesce((it->>'price')::numeric,0),
            (it->>'qty')::numeric * coalesce((it->>'price')::numeric,0), coalesce(nullif(it->>'unit',''),'Box'),
            coalesce((it->>'retail_price')::numeric,0));
  end loop;
  return jsonb_build_object('vno', p_vno, 'items_total', itotal, 'grand_total', gt);
end $$;

-- convert: hold ke retail fields (src_est, customer, discount) sale challan par carry; retail_price line-wise item_code se copy
create or replace function ws_convert_hold(p_hold text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st text; t text; res jsonb; h ws_vouchers; it jsonb; items2 jsonb := '[]'::jsonb; rp numeric;
begin
  select * into h from ws_vouchers where vno = p_hold;
  st := h.status; t := h.vtype;
  if t is distinct from 'HOLD' then raise exception 'Hold voucher nahi mila: %', p_hold; end if;
  if st <> 'Open' then raise exception 'Ye hold % hai — convert nahi ho sakta', st; end if;
  p_v := jsonb_set(p_v, '{vtype}', '"SALE"');
  p_v := jsonb_build_object('src_est', h.src_est, 'customer_name', h.customer_name, 'customer_phone', h.customer_phone, 'retail_discount', h.retail_discount) || p_v;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if it ? 'retail_price' then items2 := items2 || it; continue; end if;
    select max(retail_price) into rp from ws_voucher_items where vno = p_hold and item_code = it->>'item_code';
    items2 := items2 || (it || jsonb_build_object('retail_price', coalesce(rp,0)));
  end loop;
  res := ws_post_voucher(p_v, items2);
  update ws_vouchers set status = 'Converted', converted_to = res->>'vno' where vno = p_hold;
  return res;
end $$;

-- retail party ensure (BS, CL / BS, HR)
create or replace function ws_party_ensure(p_code text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
begin
  insert into ws_parties(code, name, phone, ptype, price_list, status, created_by)
  values (p_code, p_name, '', 'CUSTOMER', 'P1', 'Active', 'system')
  on conflict (code) do update set status = 'Active';
  return p_code;
end $$;

-- SO from estimate: ek estimate = max ek HOLD. Open ho to replace, Converted ho to error, Cancelled ho to naya.
-- p_items: [{item_code, qty, unit, retail_price}] — wholesale rate party price list se (missing → 0, Admin baad mein bhare)
create or replace function ws_so_from_estimate(p_est text, p_party_code text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ex ws_vouchers; pl text; wh text; it jsonb; items2 jsonb := '[]'::jsonb; pr numeric; res jsonb; v2 jsonb;
begin
  if coalesce(p_est,'') = '' then raise exception 'Estimate id missing'; end if;
  perform pg_advisory_xact_lock(hashtext('ws_so_est'));
  select * into ex from ws_vouchers where src_est = p_est and vtype = 'HOLD' and status in ('Open','Converted') order by created_at desc limit 1;
  if ex.vno is not null and ex.status = 'Converted' then
    raise exception 'Is estimate ka Sale Challan (%) ban chuka hai — ab edit/cancel nahi ho sakta', coalesce(ex.converted_to,'');
  end if;
  select price_list into pl from ws_parties where code = p_party_code;
  if pl is null then raise exception 'Dealer % nahi mila', p_party_code; end if;
  select code into wh from ws_warehouses order by created_at limit 1;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 then continue; end if;
    select case when pl = 'P2' then coalesce(sp2, sp1) else sp1 end into pr from ws_items where code = it->>'item_code';
    items2 := items2 || jsonb_build_object('item_code', it->>'item_code', 'qty', (it->>'qty')::numeric, 'unit', coalesce(nullif(it->>'unit',''),'Box'),
                                           'price', coalesce(pr,0), 'retail_price', coalesce((it->>'retail_price')::numeric,0),
                                           'warehouse_code', coalesce(wh,''), 'batch', '');
  end loop;
  if jsonb_array_length(items2) = 0 then
    -- koi wholesale item nahi → purana open SO cancel
    if ex.vno is not null then perform ws_cancel_voucher(ex.vno, coalesce(p_v->>'created_by','retail')); end if;
    return jsonb_build_object('vno', null);
  end if;
  v2 := coalesce(p_v,'{}'::jsonb) || jsonb_build_object('vtype','HOLD','party_code',p_party_code,'src_est',p_est,'cartage',0,'unloading',0);
  if ex.vno is not null then
    res := ws_edit_voucher(ex.vno, v2, items2);
  else
    res := ws_post_voucher(v2, items2);
  end if;
  return res;
end $$;

create or replace function ws_so_cancel_by_est(p_est text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ex ws_vouchers;
begin
  perform pg_advisory_xact_lock(hashtext('ws_so_est'));
  select * into ex from ws_vouchers where src_est = p_est and vtype = 'HOLD' and status in ('Open','Converted') order by created_at desc limit 1;
  if ex.vno is null then return jsonb_build_object('vno', null); end if;
  if ex.status = 'Converted' then
    raise exception 'Is estimate ka Sale Challan (%) ban chuka hai — cancel nahi ho sakta', coalesce(ex.converted_to,'');
  end if;
  perform ws_cancel_voucher(ex.vno, p_by);
  return jsonb_build_object('vno', ex.vno);
end $$;

-- estimate → SO/challan status (retail screen ke liye)
create or replace function ws_so_info(p_ests text[])
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('est', v.src_est, 'vno', v.vno, 'status', v.status, 'converted_to', v.converted_to,
                                               'dispatch_status', coalesce(s.dispatch_status,''), 'auto_person', coalesce(s.auto_person,''))), '[]'::jsonb)
  from ws_vouchers v left join ws_vouchers s on s.vno = v.converted_to
  where v.vtype = 'HOLD' and v.status in ('Open','Converted') and v.src_est = any(p_ests);
$$;

-- items lite (retail typeahead) — active items with names/prices
create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'cat', category_code, 'sp1', sp1, 'sp2', sp2, 'special', special) order by name), '[]'::jsonb)
  from ws_items where status <> 'Inactive';
$$;

-- special item quick-create (retail se) — same name ho to wahi lautao
create or replace function ws_special_item(p_name text, p_cat text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c text; nm text := trim(coalesce(p_name,'')); cat text := coalesce(p_cat,'');
begin
  if nm = '' then raise exception 'Item ka naam likho'; end if;
  select code into c from ws_items where lower(name) = lower(nm) limit 1;
  if c is not null then return jsonb_build_object('code', c, 'name', nm, 'existing', true); end if;
  if cat = '' or not exists (select 1 from ws_categories where code = cat) then
    select code into cat from ws_categories where lower(name) = 'special' limit 1;
    if cat is null then
      cat := 'CAT-SPL';
      insert into ws_categories(code, name, created_by) values (cat, 'Special', coalesce(p_by,'')) on conflict (code) do nothing;
    end if;
  end if;
  loop c := ws_next_no('ITM'); exit when not exists (select 1 from ws_items where code = c); end loop;
  insert into ws_items(code, name, category_code, special, created_by) values (c, nm, cat, true, coalesce(p_by,''));
  return jsonb_build_object('code', c, 'name', nm, 'existing', false);
end $$;
