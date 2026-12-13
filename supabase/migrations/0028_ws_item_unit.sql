-- v60: item unit (Box default; adhesive categories → Bags)
alter table ws_items add column if not exists unit text not null default 'Box';
update ws_items i set unit = 'Bags' from ws_categories c where c.code = i.category_code and c.name ~* 'adhesive' and i.unit = 'Box';
create or replace function ws_items_lite()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'cat', category_code, 'sp1', sp1, 'sp2', sp2, 'special', special, 'unit', unit) order by name), '[]'::jsonb)
  from ws_items where status <> 'Inactive';
$$;
