-- v94: sample kit Item Master ke andar — kit flag + sample rate per pc (default P1 ÷ pcs/box)
alter table ws_items add column if not exists kit boolean not null default false;
alter table ws_items add column if not exists sample_rate numeric;

create or replace function ws_kit_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    update ws_items set
      kit = case when r ? 'kit' then coalesce((r->>'kit')::boolean, kit) else kit end,
      sample_rate = case when r ? 'sample_rate' then nullif(r->>'sample_rate','')::numeric else sample_rate end
    where code = r->>'code';
    if found then n := n + 1; end if;
  end loop;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'kit-set', 'items', n || ' items');
  return jsonb_build_object('n', n);
end $$;

create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'cat', i.category_code, 'cat_name', c.name, 'sp1', i.sp1, 'sp2', i.sp2, 'special', i.special, 'unit', i.unit, 'review', i.review,
                                               'ppb', coalesce(i.pcs_per_box, c.pcs_per_box), 'kit', i.kit, 'sample_rate', i.sample_rate) order by i.name), '[]'::jsonb)
  from ws_items i left join ws_categories c on c.code = i.category_code where i.status <> 'Inactive';
$$;
create or replace function ws_cats_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'ppb', pcs_per_box) order by name), '[]'::jsonb) from ws_categories;
$$;
