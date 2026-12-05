-- v53.4: "Other" factories (bina PO) ka material — step 3 (dispatch slips) par likho → DSPO mein aata hai
create table if not exists ws_trip_other_items (
  id bigserial primary key,
  tno text not null references ws_trip(tno) on delete cascade,
  sup_id bigint not null references ws_trip_suppliers(id) on delete cascade,
  item_code text not null default '',
  item_name text not null,
  qty numeric not null,
  unit text not null default 'Box'
);
create index if not exists ws_trip_other_items_tno_idx on ws_trip_other_items(tno);

create or replace function ws_trip_other_items_set(p_tno text, p_sup bigint, p_items jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; nm text;
begin
  if not exists (select 1 from ws_trip_suppliers where id = p_sup and tno = p_tno and party_code = '') then raise exception 'Other factory nahi mili'; end if;
  if exists (select 1 from ws_trip where tno = p_tno and status <> 'Open') then raise exception 'Trip open nahi hai'; end if;
  delete from ws_trip_other_items where tno = p_tno and sup_id = p_sup;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    nm := trim(coalesce(it->>'item_name',''));
    if coalesce(it->>'item_code','') <> '' then select name into nm from ws_items where code = it->>'item_code'; end if;
    if coalesce(nm,'') = '' or coalesce((it->>'qty')::numeric,0) <= 0 then continue; end if;
    insert into ws_trip_other_items(tno, sup_id, item_code, item_name, qty, unit) values (p_tno, p_sup, coalesce(it->>'item_code',''), nm, (it->>'qty')::numeric, coalesce(nullif(it->>'unit',''),'Box'));
    n := n + 1;
  end loop;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'other-items', (select party_name from ws_trip_suppliers where id = p_sup) || ' · ' || n || ' items');
  return jsonb_build_object('n', n);
end $$;

create or replace function ws_trip_list(p_limit int default 200)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object(
    'suppliers', (select coalesce(jsonb_agg((to_jsonb(s) || jsonb_build_object('items', (select coalesce(jsonb_agg(to_jsonb(o) order by o.id), '[]'::jsonb) from ws_trip_other_items o where o.sup_id = s.id))) order by s.party_name), '[]'::jsonb) from ws_trip_suppliers s where s.tno = t.tno),
    'pos', (select coalesce(jsonb_agg((to_jsonb(p) || jsonb_build_object('items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]'::jsonb) from ws_po_items i where i.pono = p.pono))) order by p.pono), '[]'::jsonb) from ws_po p where p.trip_no = t.tno),
    'steps', (select coalesce(jsonb_agg(to_jsonb(s) order by s.step), '[]'::jsonb) from ws_trip_steps s where s.tno = t.tno),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', l.by_, 'kind', l.kind, 'note', l.note) order by l.at desc), '[]'::jsonb) from ws_trip_log l where l.tno = t.tno)
  ) order by t.created_at desc), '[]'::jsonb)
  from (select * from ws_trip order by created_at desc limit p_limit) t;
$$;
