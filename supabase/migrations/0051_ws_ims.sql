-- v102: IMS (inventory management) — additive. Max = ADC × lead_days(category) × SF. Read-only over stock/PO.
alter table ws_categories add column if not exists lead_days numeric;
alter table ws_categories add column if not exists supplier_code text;      -- party jisko PO jaata hai
alter table ws_categories add column if not exists ims boolean not null default true;  -- false = IMS se bahar (Special/misc)
alter table ws_items add column if not exists adc numeric;                  -- avg daily consumption (box/din)
alter table ws_items add column if not exists sf numeric;                   -- safety factor
alter table ws_items add column if not exists adc_mode text not null default 'auto'; -- auto | manual

create table if not exists ws_ims_daily (
  d date not null,
  item_code text not null,
  closing numeric not null default 0,
  reserved numeric not null default 0,
  transit numeric not null default 0,
  max_level numeric,
  avail_pct numeric,
  band text not null default '',          -- red | yellow | green | purple | none
  primary key (d, item_code)
);
alter table ws_ims_daily enable row level security;

-- band helper
create or replace function ws_ims_band(p_avail numeric, p_max numeric)
returns text language sql immutable as $$
  select case when p_max is null or p_max <= 0 then 'none'
              when p_avail < 33 then 'red' when p_avail < 66 then 'yellow' when p_avail <= 100 then 'green' else 'purple' end;
$$;

-- core dataset: per active item (IMS categories only)
create or replace function ws_ims_data()
returns jsonb language sql stable security definer set search_path = public as $$
  with st as (
    select vi.item_code,
           sum(case when v.vtype in ('PURCHASE','OPENING','SRETURN') then vi.qty when v.vtype='SALE' then -vi.qty else 0 end) as closing,
           sum(case when v.vtype='HOLD' and v.status='Open' then vi.qty else 0 end) as reserved
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
    where v.status in ('Active','Open') group by vi.item_code
  ), o30 as (
    select vi.item_code, sum(case when v.vtype='SALE' then vi.qty when v.vtype='SRETURN' then -vi.qty else 0 end) as out30
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
    where v.status='Active' and v.vtype in ('SALE','SRETURN') and v.vdate >= current_date - 30 group by vi.item_code
  ), o90 as (
    select vi.item_code, sum(case when v.vtype='SALE' then vi.qty when v.vtype='SRETURN' then -vi.qty else 0 end) as out90
    from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno
    where v.status='Active' and v.vtype in ('SALE','SRETURN') and v.vdate >= current_date - 90 group by vi.item_code
  ), tr as (
    select pi.item_code, sum(case when lower(pi.unit)='pcs' and coalesce(ws_item_ppb(pi.item_code),0) > 0 then pi.qty / ws_item_ppb(pi.item_code) else pi.qty end) as transit,
           string_agg(distinct p.pono, ', ') as ponos
    from ws_po_items pi join ws_po p on p.pono = pi.pono
    where p.status = 'Open' group by pi.item_code
  ), hist as (
    select item_code, string_agg(substr(band,1,1), '' order by d) as strip,
           sum(case when band='red' and d >= current_date-15 then 1 else 0 end) as red15,
           sum(case when band='purple' and d >= current_date-30 then 1 else 0 end) as purple30,
           count(*) filter (where d >= current_date-30) as days30
    from ws_ims_daily where d >= current_date - 15 group by item_code
  ), hist30 as (
    select item_code, sum(case when band='purple' then 1 else 0 end) as purple30, count(*) as days30
    from ws_ims_daily where d >= current_date - 30 group by item_code
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', i.code, 'name', i.name, 'cat', i.category_code, 'cat_name', c.name,
    'lead', c.lead_days, 'supplier', c.supplier_code, 'adc', i.adc, 'sf', i.sf, 'adc_mode', i.adc_mode,
    'ppb', coalesce(i.pcs_per_box, c.pcs_per_box),
    'closing', round(coalesce(st.closing,0),2), 'reserved', round(coalesce(st.reserved,0),2),
    'transit', round(coalesce(tr.transit,0),2), 'ponos', coalesce(tr.ponos,''),
    'out30', round(coalesce(o30.out30,0),2), 'out90', round(coalesce(o90.out90,0),2),
    'strip', coalesce(hist.strip,''), 'red15', coalesce(hist.red15,0), 'purple30', coalesce(hist30.purple30,0), 'days30', coalesce(hist30.days30,0)
  ) order by c.name, i.name), '[]'::jsonb)
  from ws_items i join ws_categories c on c.code = i.category_code
  left join st on st.item_code = i.code left join o30 on o30.item_code = i.code left join o90 on o90.item_code = i.code
  left join tr on tr.item_code = i.code left join hist on hist.item_code = i.code left join hist30 on hist30.item_code = i.code
  where i.status = 'Active' and coalesce(c.ims, true);
$$;

-- set category / item IMS fields: rows [{kind:'cat'|'item', code, lead_days?, supplier_code?, ims?, adc?, sf?, adc_mode?}]
create or replace function ws_ims_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if r->>'kind' = 'cat' then
      update ws_categories set
        lead_days = case when r ? 'lead_days' then nullif(r->>'lead_days','')::numeric else lead_days end,
        supplier_code = case when r ? 'supplier_code' then nullif(r->>'supplier_code','') else supplier_code end,
        ims = case when r ? 'ims' then (r->>'ims')::boolean else ims end
      where code = r->>'code';
    else
      update ws_items set
        adc = case when r ? 'adc' then nullif(r->>'adc','')::numeric else adc end,
        sf = case when r ? 'sf' then nullif(r->>'sf','')::numeric else sf end,
        adc_mode = case when r ? 'adc_mode' then coalesce(nullif(r->>'adc_mode',''),'auto') else adc_mode end
      where code = r->>'code';
    end if;
    if found then n := n + 1; end if;
  end loop;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'ims-set', 'ims', n || ' rows');
  return jsonb_build_object('n', n);
end $$;

-- ADC auto: (SALE − SRETURN) last p_days ÷ p_days, boxes. preview (apply=false) ya apply (manual-mode items skip)
create or replace function ws_ims_adc_auto(p_days int, p_apply boolean, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare days int := greatest(coalesce(p_days,90),7); n int := 0; res jsonb;
begin
  create temp table _adc on commit drop as
    select i.code, i.name, i.adc as old_adc, i.adc_mode,
           round(coalesce((select sum(case when v.vtype='SALE' then vi.qty else -vi.qty end) from ws_voucher_items vi join ws_vouchers v on v.vno=vi.vno
                           where vi.item_code = i.code and v.status='Active' and v.vtype in ('SALE','SRETURN') and v.vdate >= current_date - days),0) / days, 4) as new_adc
    from ws_items i where i.status='Active';
  if p_apply then
    update ws_items i set adc = a.new_adc from _adc a where a.code = i.code and i.adc_mode <> 'manual' and a.new_adc <> coalesce(i.adc,-1);
    get diagnostics n = row_count;
    insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'ims-adc-auto', 'ims', n || ' items, ' || days || ' din');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',code,'name',name,'old',old_adc,'new',new_adc,'mode',adc_mode) order by new_adc desc), '[]'::jsonb) into res
  from _adc where new_adc <> coalesce(old_adc,-1) or old_adc is null;
  return jsonb_build_object('n', n, 'days', days, 'rows', res);
end $$;

-- nightly snapshot (idempotent per day)
create or replace function ws_ims_snapshot(p_d date default current_date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into ws_ims_daily(d, item_code, closing, reserved, transit, max_level, avail_pct, band)
  select p_d, x.code, x.closing, x.reserved, x.transit, x.mx,
         case when x.mx > 0 then round((x.closing - x.reserved + x.transit) / x.mx * 100, 1) else null end,
         ws_ims_band(case when x.mx > 0 then (x.closing - x.reserved + x.transit) / x.mx * 100 else null end, x.mx)
  from (
    select (e->>'code') as code, (e->>'closing')::numeric as closing, (e->>'reserved')::numeric as reserved, (e->>'transit')::numeric as transit,
           case when (e->>'adc') is not null and (e->>'lead') is not null and (e->>'sf') is not null
                then (e->>'adc')::numeric * (e->>'lead')::numeric * (e->>'sf')::numeric else null end as mx
    from jsonb_array_elements(ws_ims_data()) e
  ) x
  on conflict (d, item_code) do update set closing = excluded.closing, reserved = excluded.reserved, transit = excluded.transit,
    max_level = excluded.max_level, avail_pct = excluded.avail_pct, band = excluded.band;
  get diagnostics n = row_count;
  return jsonb_build_object('d', p_d, 'n', n);
end $$;

-- nightly snapshot 23:45 IST (18:15 UTC) via pg_cron (Supabase par available); fail ho to chhod do — client bhi roz pehli IMS open par snapshot leta hai
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then raise notice 'pg_cron not available: %', sqlerrm; end;
  begin
    perform cron.unschedule('ims-snapshot');
  exception when others then null; end;
  begin
    perform cron.schedule('ims-snapshot', '15 18 * * *', 'select public.ws_ims_snapshot()');
  exception when others then raise notice 'cron schedule failed: %', sqlerrm; end;
end $$;
