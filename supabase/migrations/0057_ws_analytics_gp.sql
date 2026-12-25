-- v115: GP (gross profit) in analytics — sale amount − boxes × purchase_price
create or replace function ws_analytics(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with v as (
    select v.vno, v.vtype, v.vdate, v.party_code, v.party_name, v.created_by, v.grand_total,
           case when v.vtype='SALE' then v.grand_total else -v.grand_total end as amt
    from ws_vouchers v where v.status='Active' and v.vtype in ('SALE','SRETURN') and v.vdate between p_from and p_to
  ), li as (  -- party × item lines (boxes)
    select v.party_code, vi.item_code, i.name as item_name, i.category_code, c.name as cat_name,
           sum(case when v.vtype='SALE' then vi.qty else -vi.qty end) as boxes,
           sum(case when v.vtype='SALE' then vi.amount else -vi.amount end) as amt,
           -- v115 GP: cost = boxes × item purchase price (Item Master ka current purchase_price); null price → cost unknown
           sum(case when i.purchase_price is not null then (case when v.vtype='SALE' then vi.qty else -vi.qty end) * i.purchase_price end) as cost,
           sum(case when i.purchase_price is null then (case when v.vtype='SALE' then vi.qty else -vi.qty end) else 0 end) as nocost_boxes,
           sum(case when i.purchase_price is null then (case when v.vtype='SALE' then vi.amount else -vi.amount end) else 0 end) as nocost_amt
    from v join ws_voucher_items vi on vi.vno = v.vno join ws_items i on i.code = vi.item_code left join ws_categories c on c.code = i.category_code
    group by v.party_code, vi.item_code, i.name, i.category_code, c.name
  ), dl as (
    select v.party_code, max(v.party_name) as party_name, count(*) filter (where v.vtype='SALE') as n, count(*) filter (where v.vtype='SRETURN') as nret,
           sum(v.amt) as amt, sum(case when v.vtype='SRETURN' then v.grand_total else 0 end) as ret, max(v.vdate) filter (where v.vtype='SALE') as last_sale
    from v group by v.party_code
  ), lastall as (  -- har dealer ki aakhri sale kabhi bhi (dormant check)
    select party_code, max(vdate) as last_any from ws_vouchers where status='Active' and vtype='SALE' group by party_code
  ), mo as (
    select to_char(date_trunc('month', vdate),'YYYY-MM') as m, sum(amt) as amt, count(*) filter (where vtype='SALE') as n
    from ws_vouchers v2, lateral (select case when v2.vtype='SALE' then v2.grand_total else -v2.grand_total end as amt) x
    where v2.status='Active' and v2.vtype in ('SALE','SRETURN') and v2.vdate >= (date_trunc('month', current_date) - interval '11 months')::date
    group by 1
  ), dow as (
    select extract(isodow from vdate)::int as d, sum(amt) as amt, count(*) as n from v where vtype='SALE' group by 1
  ), rc as (
    select coalesce(sum(case when direction='IN' then amount else 0 end),0) as rin, coalesce(sum(case when direction='OUT' then amount else 0 end),0) as rout
    from ws_payments where status='Active' and pdate between p_from and p_to
  ), bal as (
    select (b->>'code') as code, (b->>'balance')::numeric as balance from jsonb_array_elements(ws_party_balances()) b
  ), byuser as (
    select created_by, count(*) as n, sum(amt) as amt from v where vtype='SALE' group by created_by
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'dealers', (select coalesce(jsonb_agg(jsonb_build_object('code', dl.party_code, 'name', dl.party_name, 'n', dl.n, 'nret', dl.nret, 'amt', round(dl.amt,2), 'ret', round(dl.ret,2),
                 'last', dl.last_sale, 'last_any', la.last_any, 'bal', coalesce(bal.balance,0)) order by dl.amt desc), '[]'::jsonb)
                from dl left join lastall la on la.party_code = dl.party_code left join bal on bal.code = dl.party_code),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('p', party_code, 'i', item_code, 'n', item_name, 'c', cat_name, 'q', round(boxes,2), 'a', round(amt,2), 'k', round(cost,2), 'nq', round(nocost_boxes,2), 'na', round(nocost_amt,2))), '[]'::jsonb) from li),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('m', m, 'amt', round(amt,2), 'n', n) order by m), '[]'::jsonb) from mo),
    'dow', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'amt', round(amt,2), 'n', n) order by d), '[]'::jsonb) from dow),
    'receipts_in', (select rin from rc), 'payments_out', (select rout from rc),
    'by_user', (select coalesce(jsonb_agg(jsonb_build_object('u', created_by, 'n', n, 'amt', round(amt,2)) order by amt desc), '[]'::jsonb) from byuser),
    'dormant', (select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'last', la.last_any, 'bal', coalesce(bal.balance,0)) order by la.last_any), '[]'::jsonb)
                from ws_parties p join lastall la on la.party_code = p.code left join bal on bal.code = p.code
                where p.status='Active' and la.last_any < current_date - 30 and p.code not in ('OWNER','BSCL','BSHR')),
    'outstanding', (select coalesce(sum(balance) filter (where balance > 0),0) from bal)
  );
$$;
