-- v55: item/category delete (sirf unused), bulk price set (Excel upload)
create or replace function ws_item_delete(p_code text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; used text := '';
begin
  select name into nm from ws_items where code = p_code;
  if nm is null then raise exception 'Item nahi mila'; end if;
  if exists (select 1 from ws_voucher_items where item_code = p_code) then used := used || 'wholesale voucher (sale/purchase/SO/opening), '; end if;
  if exists (select 1 from ws_po_items where item_code = p_code) then used := used || 'purchase order, '; end if;
  if exists (select 1 from ws_trip_other_items where item_code = p_code) then used := used || 'lorry trip, '; end if;
  if exists (select 1 from erp_rows where tab = 'EstimateItems' and vals->>8 = p_code) then used := used || 'retail estimate, '; end if;
  if used <> '' then raise exception '"%" delete nahi ho sakta — use hua hai: %', nm, rtrim(used, ', '); end if;
  delete from ws_items where code = p_code;
  return jsonb_build_object('code', p_code, 'name', nm);
end $$;

create or replace function ws_category_delete(p_code text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; n int;
begin
  select name into nm from ws_categories where code = p_code;
  if nm is null then raise exception 'Category nahi mili'; end if;
  select count(*) into n from ws_items where category_code = p_code;
  if n > 0 then raise exception '"%" delete nahi ho sakti — % items is category mein hain', nm, n; end if;
  delete from ws_categories where code = p_code;
  return jsonb_build_object('code', p_code, 'name', nm);
end $$;

-- bulk prices: [{code, purchase_price, sp1, sp2}] — jo value di hai wahi update (khaali = chhod do)
create or replace function ws_items_prices_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0; miss text[] := '{}';
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if not exists (select 1 from ws_items where code = r->>'code') then miss := miss || (r->>'code'); continue; end if;
    update ws_items set
      purchase_price = case when coalesce(r->>'purchase_price','') <> '' then (r->>'purchase_price')::numeric else purchase_price end,
      sp1 = case when coalesce(r->>'sp1','') <> '' then (r->>'sp1')::numeric else sp1 end,
      sp2 = case when coalesce(r->>'sp2','') <> '' then (r->>'sp2')::numeric else sp2 end
    where code = r->>'code';
    n := n + 1;
  end loop;
  return jsonb_build_object('updated', n, 'missing', to_jsonb(miss));
end $$;
