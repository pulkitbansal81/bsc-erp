-- v107: vouchers on demand (client cache sirf recent rakhta hai) — single + date range, same shape as ws_recent.vouchers
create or replace function ws_voucher_get(p_vno text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select row_to_json(v2)::jsonb from (
    select v.*, (select coalesce(jsonb_agg(row_to_json(vi) order by vi.id),'[]'::jsonb) from ws_voucher_items vi where vi.vno = v.vno) as items
    from ws_vouchers v where v.vno = p_vno) v2), 'null'::jsonb);
$$;
create or replace function ws_vouchers_range(p_from date, p_to date, p_vtype text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(row_to_json(v2) order by v2.created_at desc) from (
    select v.*, (select coalesce(jsonb_agg(row_to_json(vi) order by vi.id),'[]'::jsonb) from ws_voucher_items vi where vi.vno = v.vno) as items
    from ws_vouchers v where v.vdate between p_from and p_to and (p_vtype is null or v.vtype = p_vtype)
    order by v.created_at desc limit 3000) v2), '[]'::jsonb);
$$;
