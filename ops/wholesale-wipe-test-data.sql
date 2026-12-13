-- CUTOVER: wholesale TEST transactions saaf — masters (categories, items, parties, warehouses, lists) aur OPENING stock vouchers RAKHE jaate hain.
-- Supabase SQL Editor mein ek baar chalao. Pehle SELECT wala block dekho, phir COMMIT.
begin;

-- kya jayega (dekh lo)
select 'vouchers (non-opening)' what, count(*) from ws_vouchers where vtype <> 'OPENING'
union all select 'payments', count(*) from ws_payments
union all select 'expenses', count(*) from ws_expenses
union all select 'cheques', count(*) from cheque_status
union all select 'purchase orders', count(*) from ws_po
union all select 'trips', count(*) from ws_trip
union all select 'special items (retail test se)', count(*) from ws_items where special
union all select 'opening vouchers (RAHENGE)', count(*) from ws_vouchers where vtype = 'OPENING';

-- transactions
delete from ws_voucher_items where vno in (select vno from ws_vouchers where vtype <> 'OPENING');
delete from ws_vouchers where vtype <> 'OPENING';
delete from ws_payments;
delete from ws_expenses;
delete from cheque_status;
delete from ws_trip_other_items;
delete from ws_trip_log;
delete from ws_trip_steps;
delete from ws_trip_suppliers;
delete from ws_trip;
delete from ws_po_log;
delete from ws_po_steps;
delete from ws_po_items;
delete from ws_po;
delete from ws_ready_list;
delete from ws_cash_opening;

-- retail test estimates se bane "Spl" items (jo kisi opening stock mein nahi)
delete from ws_items where special and code not in (select item_code from ws_voucher_items);

-- numbering reset (OP aur ITM nahi — wo masters/opening ke hain)
update ws_counters set n = 0 where prefix in ('SV','SR','HO','PV','WP','WE','PO','TR','DS');

-- baad mein (dekh lo)
select 'vouchers left' what, count(*) from ws_vouchers
union all select 'items', count(*) from ws_items
union all select 'parties', count(*) from ws_parties
union all select 'stock lines (opening)', count(*) from ws_voucher_items;

commit;
