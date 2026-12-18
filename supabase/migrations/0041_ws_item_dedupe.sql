-- v83: duplicate specials rokna + merge tool
alter table ws_items add column if not exists review boolean not null default false;  -- naya special → review pending

create or replace function ws_item_norm(t text) returns text language sql immutable as $$
  select trim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(t,'')), '(\d)\s*[x×*]\s*(\d)', '\1x\2', 'g'), '(\d)\s*(ft|feet|'')', '\1ft', 'g'), '[^a-z0-9]+', ' ', 'g'))
$$;

-- special item: normalized naam same ho to wahi item (spaces/case/dash/2x4 vs 2 X 4 ignore)
create or replace function ws_special_item(p_name text, p_cat text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c text; en text; nm text := trim(coalesce(p_name,'')); cat text := coalesce(p_cat,'');
begin
  if nm = '' then raise exception 'Item ka naam likho'; end if;
  select code, name into c, en from ws_items where ws_item_norm(name) = ws_item_norm(nm) order by (status='Active') desc, special asc, created_at limit 1;
  if c is not null then return jsonb_build_object('code', c, 'name', en, 'existing', true); end if;
  if cat = '' or not exists (select 1 from ws_categories where code = cat) then
    select code into cat from ws_categories where lower(name) = 'special' limit 1;
    if cat is null then
      cat := 'CAT-SPL';
      insert into ws_categories(code, name, created_by) values (cat, 'Special', coalesce(p_by,'')) on conflict (code) do nothing;
    end if;
  end if;
  loop c := ws_next_no('ITM'); exit when not exists (select 1 from ws_items where code = c); end loop;
  insert into ws_items(code, name, category_code, special, review, created_by) values (c, nm, cat, true, true, coalesce(p_by,''));
  return jsonb_build_object('code', c, 'name', nm, 'existing', false);
end $$;

create or replace function ws_item_review_clear(p_code text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update ws_items set review = false where code = p_code;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'item-review-ok', p_code, '');
  return jsonb_build_object('code', p_code);
end $$;

-- merge: src ke saare records dst par, src delete
create or replace function ws_item_merge(p_src text, p_dst text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s ws_items; d ws_items; n1 int; n2 int; n3 int; n4 int;
begin
  if p_src = p_dst then raise exception 'Same item hai'; end if;
  select * into s from ws_items where code = p_src; if s.code is null then raise exception 'Source item nahi mila'; end if;
  select * into d from ws_items where code = p_dst; if d.code is null then raise exception 'Target item nahi mila'; end if;
  update ws_voucher_items set item_code = d.code, item_name = d.name where item_code = s.code; get diagnostics n1 = row_count;
  update ws_po_items set item_code = d.code, item_name = d.name where item_code = s.code; get diagnostics n2 = row_count;
  update ws_trip_other_items set item_code = d.code, item_name = d.name where item_code = s.code; get diagnostics n3 = row_count;
  update erp_rows set vals = jsonb_set(jsonb_set(vals, '{8}', to_jsonb(d.code)), '{2}', to_jsonb(d.name))
   where tab = 'EstimateItems' and vals->>8 = s.code; get diagnostics n4 = row_count;
  -- dst par purchase price khali ho aur src par ho to le lo
  if d.purchase_price is null and s.purchase_price is not null then update ws_items set purchase_price = s.purchase_price where code = d.code; end if;
  delete from ws_items where code = s.code;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'item-merge', s.code || '→' || d.code,
    s.name || ' → ' || d.name || ' · vouchers ' || n1 || ', po ' || n2 || ', trips ' || n3 || ', estimates ' || n4);
  return jsonb_build_object('src', s.code, 'dst', d.code, 'vouchers', n1, 'po', n2, 'trips', n3, 'estimates', n4);
end $$;

create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'cat', category_code, 'sp1', sp1, 'sp2', sp2, 'special', special, 'unit', unit, 'review', review) order by name), '[]'::jsonb)
  from ws_items where status <> 'Inactive';
$$;
