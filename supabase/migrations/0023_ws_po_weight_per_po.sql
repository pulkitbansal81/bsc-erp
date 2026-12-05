-- v53.3: weight PO-wise (ws_po.ready_weight); ready list = supplier-wise SUM; trip supplier weight = sum of its POs
alter table ws_po add column if not exists ready_weight numeric;

drop function if exists ws_po_weight(text, numeric, text);
create or replace function ws_po_weight(p_pono text, p_weight numeric, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p ws_po; nowts timestamptz := now(); tno_ text := '';
begin
  select * into p from ws_po where pono = p_pono;
  if p.pono is null then raise exception 'PO nahi mila'; end if;
  if p.status <> 'Open' then raise exception 'PO open nahi hai'; end if;
  if p.trip_no <> '' then raise exception 'PO trip % mein hai — weight ab nahi badlega', p.trip_no; end if;
  if p.ready_status not in ('Ready','Half Ready') then raise exception 'Pehle Order status Ready / Half Ready karo'; end if;
  if p_weight is null or p_weight <= 0 then raise exception 'Weight (ton) likho'; end if;
  update ws_po set ready_weight = p_weight where pono = p_pono;
  update ws_po_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = 'Ready weight ' || p_weight || 'T'
    where pono = p_pono and step = 4 and status = 'Pending';
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'ready-list', 'Weight ' || p_weight || 'T');
  if not exists (select 1 from ws_trip t join ws_trip_steps s on s.tno = t.tno and s.step = 2 where t.status = 'Open' and s.status = 'Pending') then
    tno_ := (ws_trip_create(jsonb_build_object('comments', 'Auto — ' || p.party_name || ' ' || p_pono || ' ' || p_weight || 'T ready'), p_by))->>'tno';
  end if;
  return jsonb_build_object('pono', p_pono, 'weight', p_weight, 'tno', tno_);
end $$;

create or replace function ws_ready_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('party_code', x.party_code, 'party_name', x.party_name, 'weight', x.weight, 'updated_at', x.updated_at, 'updated_by', x.updated_by, 'pos', x.pos, 'po_weights', x.po_weights) order by x.party_name), '[]'::jsonb)
  from (select p.party_code, max(p.party_name) party_name, sum(coalesce(p.ready_weight,0)) weight, max(s.actual_at) updated_at, max(s.done_by) updated_by,
               jsonb_agg(p.pono order by p.pono) pos, jsonb_object_agg(p.pono, coalesce(p.ready_weight,0)) po_weights
        from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done'
        where p.status = 'Open' and p.trip_no = '' group by p.party_code) x;
$$;

create or replace function ws_trip_book(p_tno text, p_v jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz; f jsonb; pn text; w numeric; n int := 0;
begin
  if coalesce(p_v->>'vehicle_no','') = '' then raise exception 'Vehicle number likho'; end if;
  if exists (select 1 from ws_trip_steps where tno = p_tno and step = 2 and status = 'Done') then raise exception 'Lorry pehle hi book hai'; end if;
  delete from ws_trip_suppliers where tno = p_tno;
  for f in select * from jsonb_array_elements(coalesce(p_v->'factories','[]'::jsonb)) loop
    select name into pn from ws_parties where code = f->>'party_code';
    if pn is null then raise exception 'Factory nahi mili: %', f->>'party_code'; end if;
    select sum(coalesce(p.ready_weight,0)) into w from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done' where p.status = 'Open' and p.trip_no = '' and p.party_code = f->>'party_code';
    if w is null then raise exception '% ready list mein nahi hai', pn; end if;
    insert into ws_trip_suppliers(tno, party_code, party_name, weight, crossing, included) values (p_tno, f->>'party_code', pn, w, coalesce((f->>'crossing')::boolean,false), true);
    update ws_po set trip_no = p_tno, stage = 'In Transit' where status = 'Open' and trip_no = '' and party_code = f->>'party_code'
      and pono in (select pono from ws_po_steps where step = 4 and status = 'Done');
    insert into ws_po_log(pono, by_, kind, note) select pono, coalesce(p_by,''), 'transit', p_tno || ' · ' || (p_v->>'vehicle_no') from ws_po where trip_no = p_tno and party_code = f->>'party_code';
    n := n + 1;
  end loop;
  for f in select * from jsonb_array_elements(coalesce(p_v->'others','[]'::jsonb)) loop
    if coalesce(trim(f->>'name'),'') = '' then continue; end if;
    insert into ws_trip_suppliers(tno, party_code, party_name, weight, crossing, included) values (p_tno, '', trim(f->>'name'), coalesce((f->>'weight')::numeric,0), coalesce((f->>'crossing')::boolean,false), true);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek factory chuno'; end if;
  t := ws_trip_step_done(p_tno, 2, p_by, coalesce(p_v->>'comments',''));
  update ws_trip set vehicle_no = p_v->>'vehicle_no', driver_no = coalesce(p_v->>'driver_no',''), rate = (p_v->>'rate')::numeric, comments = coalesce(p_v->>'comments', comments) where tno = p_tno;
  update ws_trip_steps set planned_at = t + interval '1 day' where tno = p_tno and step = 3;
  update ws_trip_steps set planned_at = t + interval '4 days' where tno = p_tno and step = 5;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'book', 'Lorry ' || (p_v->>'vehicle_no') || ' · driver ' || coalesce(p_v->>'driver_no','') || ' · rate ' || coalesce(p_v->>'rate',''));
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_cancel(p_tno text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update ws_trip set status = 'Cancelled' where tno = p_tno and status = 'Open';
  if not found then raise exception 'Trip open nahi hai'; end if;
  update ws_po set trip_no = '', stage = '' where trip_no = p_tno;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'cancel', '');
  return jsonb_build_object('tno', p_tno);
end $$;

-- purani supplier-wise list ka weight un POs par daal do jinka ready_weight khaali hai (ek PO ho to poora, zyada ho to pehle par)
do $$ declare r record; begin
  for r in select party_code, weight from ws_ready_list where weight > 0 loop
    update ws_po set ready_weight = r.weight where pono = (select p.pono from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done' where p.status = 'Open' and p.trip_no = '' and p.party_code = r.party_code and p.ready_weight is null order by p.created_at limit 1);
  end loop;
end $$;
