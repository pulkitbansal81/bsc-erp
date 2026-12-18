-- v82.1: estimate qty text ho sakta hai — safe cast
create or replace function ws_item_usage(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x.d desc nulls last), '[]'::jsonb) from (
    select 'voucher' as kind, v.vno as ref, v.vtype as sub, v.vdate::text as d, coalesce(nullif(v.party_name,''), v.customer_name, '') as who, v.status, sum(vi.qty) as qty
      from ws_voucher_items vi join ws_vouchers v on v.vno = vi.vno where vi.item_code = p_code group by v.vno, v.vtype, v.vdate, v.party_name, v.customer_name, v.status
    union all
    select 'po', p.pono, 'PO', p.podate::text, p.party_name, p.status, sum(pi.qty)
      from ws_po_items pi join ws_po p on p.pono = pi.pono where pi.item_code = p_code group by p.pono, p.podate, p.party_name, p.status
    union all
    select 'trip', t.tno, 'Lorry trip', t.created_at::date::text, ''::text, t.status, sum(o.qty)
      from ws_trip_other_items o join ws_trip t on t.tno = o.tno where o.item_code = p_code group by t.tno, t.created_at, t.status
    union all
    select 'estimate', e.vals->>1, 'Retail estimate', null::text, ''::text, ''::text,
           sum(case when (e.vals->>3) ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' then trim(e.vals->>3)::numeric else 0 end)
      from erp_rows e where e.tab = 'EstimateItems' and e.vals->>8 = p_code group by e.vals->>1
  ) x
$$;
