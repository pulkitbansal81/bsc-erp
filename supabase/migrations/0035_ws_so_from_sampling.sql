-- v72: Sampling sheet → wholesale Sales Order (HOLD). Items naam se match (ws_special_item: exact naam ya naya Special item), qty pcs, rate, sampling discount %.
create or replace function ws_so_from_sampling(p_samp text, p_party text, p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ex record; it jsonb; items2 jsonb := '[]'::jsonb; wh text; sp jsonb; v2 jsonb; res jsonb; byn text := coalesce(p_v->>'created_by','');
begin
  if coalesce(trim(p_samp),'') = '' then raise exception 'Sampling ID khali'; end if;
  select vno, status into ex from ws_vouchers where src_est = p_samp and vtype = 'HOLD' and status in ('Open','Converted') order by created_at desc limit 1;
  if ex.vno is not null then return jsonb_build_object('vno', ex.vno, 'existing', true, 'status', ex.status); end if;
  if not exists (select 1 from ws_parties where code = p_party and status = 'Active') then raise exception 'Dealer nahi mila — Party Master mein add karo'; end if;
  select code into wh from ws_warehouses order by created_at limit 1;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 or coalesce(trim(it->>'name'),'') = '' then continue; end if;
    sp := ws_special_item(trim(it->>'name'), '', byn);
    items2 := items2 || jsonb_build_object('item_code', sp->>'code', 'qty', (it->>'qty')::numeric, 'unit', coalesce(nullif(it->>'unit',''),'Pcs'),
                                           'price', coalesce((it->>'price')::numeric,0), 'warehouse_code', coalesce(wh,''), 'batch', '',
                                           'narration', coalesce(it->>'narration',''));
  end loop;
  if jsonb_array_length(items2) = 0 then raise exception 'Koi item nahi'; end if;
  v2 := coalesce(p_v,'{}'::jsonb) || jsonb_build_object('vtype','HOLD','party_code',p_party,'src_est',p_samp,'cartage',0,'unloading',0,
          'notes', 'Sampling sheet ' || p_samp || case when coalesce(p_v->>'notes','') <> '' then ' · ' || (p_v->>'notes') else '' end,
          'delivery_type', coalesce(nullif(p_v->>'delivery_type',''),'Delivery'));
  res := ws_post_voucher(v2, items2);
  return res || jsonb_build_object('existing', false);
end $$;

create or replace function ws_parties_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'ptype', ptype) order by name), '[]'::jsonb) from ws_parties where status = 'Active';
$$;
