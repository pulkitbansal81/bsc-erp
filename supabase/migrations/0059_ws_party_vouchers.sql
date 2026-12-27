-- v118: party ke vouchers items ke saath (ledger share PDF — slip detail)
create or replace function ws_party_vouchers(p_party text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(row_to_json(v2) order by v2.vdate, v2.created_at) from (
    select v.vno, v.vtype, v.vdate, v.status, v.grand_total, v.round_off, v.notes, v.created_at,
           (select coalesce(jsonb_agg(jsonb_build_object('name', vi.item_name, 'qty', vi.qty, 'unit', vi.unit, 'pcs', vi.pcs, 'price', vi.price, 'amount', vi.amount, 'batch', vi.batch) order by vi.id),'[]'::jsonb) from ws_voucher_items vi where vi.vno = v.vno) as items
    from ws_vouchers v where v.party_code = p_party and v.status = 'Active' and v.vtype in ('SALE','SRETURN','PURCHASE')) v2), '[]'::jsonb);
$$;
