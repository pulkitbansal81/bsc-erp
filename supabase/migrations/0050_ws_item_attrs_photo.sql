-- v96: item attributes + photo (old "item list" sheet retire) — finish/tags (free text), sq ft per box, notes, photo_url
alter table ws_items add column if not exists finish text;
alter table ws_items add column if not exists sqft_per_box numeric;
alter table ws_items add column if not exists notes text;
alter table ws_items add column if not exists photo_url text;

create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', i.code, 'name', i.name, 'cat', i.category_code, 'cat_name', c.name,
    'sp1', i.sp1, 'sp2', i.sp2, 'special', coalesce(i.special,false), 'unit', i.unit, 'review', coalesce(i.review,false),
    'ppb', coalesce(i.pcs_per_box, c.pcs_per_box), 'kit', coalesce(i.kit,false), 'sample_rate', i.sample_rate,
    'photo', i.photo_url, 'finish', i.finish) order by i.name), '[]'::jsonb)
  from ws_items i left join ws_categories c on c.code = i.category_code
  where i.status = 'Active';
$$;

-- bulk attrs import (migration from sheet): [{code, finish, sqft_per_box, notes, pcs_per_box?}] — pcs_per_box sirf jahan khaali
create or replace function ws_item_attrs_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    update ws_items set
      finish = case when r ? 'finish' then nullif(trim(r->>'finish'),'') else finish end,
      sqft_per_box = case when r ? 'sqft_per_box' then nullif(r->>'sqft_per_box','')::numeric else sqft_per_box end,
      notes = case when r ? 'notes' then nullif(trim(r->>'notes'),'') else notes end,
      photo_url = case when r ? 'photo_url' then nullif(trim(r->>'photo_url'),'') else photo_url end,
      pcs_per_box = case when r ? 'pcs_per_box' and pcs_per_box is null then nullif(r->>'pcs_per_box','')::numeric else pcs_per_box end
    where code = r->>'code';
    if found then n := n + 1; end if;
  end loop;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'attrs-set', 'items', n || ' items');
  return jsonb_build_object('n', n);
end $$;
