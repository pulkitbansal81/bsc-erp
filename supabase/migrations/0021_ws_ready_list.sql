-- v53.1: Order Ready List — FMS-1 step 4 supplier-wise weight → standing list (Anmol 30T, Itaca 10T…)
--  FMS-2 step 0 = yahi list; trip (lorry) step 2 par factories list se chun ke (+ Others name–weight) attach hoti hain.
create table if not exists ws_ready_list (
  party_code text primary key,
  party_name text not null default '',
  weight numeric not null default 0,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table ws_trip_suppliers alter column party_code set default '';
alter table ws_trip_suppliers drop constraint if exists ws_trip_suppliers_pkey;
alter table ws_trip_suppliers add column if not exists id bigserial;
alter table ws_trip_suppliers add primary key (id);

-- FMS-1 step 4: supplier ka ready weight → list mein; us supplier ke ready POs (trip mein nahi) ka step 4 Done
create or replace function ws_po_weight(p_party text, p_weight numeric, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pn text; nowts timestamptz := now(); n int;
begin
  select name into pn from ws_parties where code = p_party;
  if pn is null then raise exception 'Supplier nahi mila'; end if;
  if p_weight is null or p_weight <= 0 then raise exception 'Weight (ton) likho'; end if;
  select count(*) into n from ws_po where status = 'Open' and trip_no = '' and party_code = p_party and ready_status in ('Ready','Half Ready');
  if n = 0 then raise exception '% ka koi ready PO nahi', pn; end if;
  insert into ws_ready_list(party_code, party_name, weight, updated_by, updated_at) values (p_party, pn, p_weight, coalesce(p_by,''), nowts)
  on conflict (party_code) do update set weight = excluded.weight, updated_by = excluded.updated_by, updated_at = nowts, party_name = excluded.party_name;
  update ws_po_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = 'Ready weight ' || p_weight || 'T'
    where step = 4 and status = 'Pending' and pono in (select pono from ws_po where status = 'Open' and trip_no = '' and party_code = p_party and ready_status in ('Ready','Half Ready'));
  insert into ws_po_log(pono, by_, kind, note) select pono, coalesce(p_by,''), 'ready-list', 'Weight ' || p_weight || 'T' from ws_po where status = 'Open' and trip_no = '' and party_code = p_party and ready_status in ('Ready','Half Ready');
  return jsonb_build_object('party_code', p_party, 'weight', p_weight);
end $$;

-- Order ready list: suppliers jinke POs step 4 Done aur trip mein nahi
create or replace function ws_ready_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('party_code', x.party_code, 'party_name', x.party_name, 'weight', coalesce(r.weight,0), 'updated_at', r.updated_at, 'updated_by', r.updated_by,
                                               'pos', x.pos) order by x.party_name), '[]'::jsonb)
  from (select p.party_code, max(p.party_name) party_name, jsonb_agg(p.pono order by p.pono) pos
        from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done'
        where p.status = 'Open' and p.trip_no = '' group by p.party_code) x
  left join ws_ready_list r on r.party_code = x.party_code;
$$;

-- FMS-2 step 0: trip shuru (ready list = step 0 view)
create or replace function ws_trip_create(p_v jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tno_ text; nowts timestamptz := now();
begin
  perform pg_advisory_xact_lock(hashtext('ws_trip'));
  if not exists (select 1 from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done' where p.status = 'Open' and p.trip_no = '') then
    raise exception 'Order ready list khaali hai — pehle FMS-1 step 4 (weight) bharo';
  end if;
  tno_ := ws_next_no('TR');
  insert into ws_trip(tno, comments, created_by, created_at) values (tno_, coalesce(p_v->>'comments',''), coalesce(p_by,''), nowts);
  insert into ws_trip_steps(tno, step, name, planned_at, actual_at, status, done_by) values
    (tno_, 0, 'Make order ready list', nowts, nowts, 'Done', coalesce(p_by,'')),
    (tno_, 1, 'Price try for lorry (combination)', ws_work_add(nowts, 2), null, 'Pending', ''),
    (tno_, 2, 'Book lorry', null, null, 'Pending', ''),
    (tno_, 3, 'Take dispatch slips (sync PO)', null, null, 'Pending', ''),
    (tno_, 4, 'Print DSPO', null, null, 'Pending', ''),
    (tno_, 5, 'Receive goods & QC', null, null, 'Pending', ''),
    (tno_, 6, 'Report problem to factory', null, null, 'Pending', ''),
    (tno_, 7, 'Convert PO → purchase voucher & close', null, null, 'Pending', '');
  insert into ws_trip_log(tno, by_, kind, note) values (tno_, coalesce(p_by,''), 'create', '');
  return jsonb_build_object('tno', tno_);
end $$;

-- step 2: book lorry — factories ready list se (party_code + crossing) + others (name, weight) + vehicle/driver/rate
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
    if not exists (select 1 from ws_po p join ws_po_steps s on s.pono = p.pono and s.step = 4 and s.status = 'Done' where p.status = 'Open' and p.trip_no = '' and p.party_code = f->>'party_code') then
      raise exception '% ready list mein nahi hai', pn;
    end if;
    select weight into w from ws_ready_list where party_code = f->>'party_code';
    insert into ws_trip_suppliers(tno, party_code, party_name, weight, crossing, included) values (p_tno, f->>'party_code', pn, coalesce(w,0), coalesce((f->>'crossing')::boolean,false), true);
    update ws_po set trip_no = p_tno, stage = 'In Transit' where status = 'Open' and trip_no = '' and party_code = f->>'party_code'
      and pono in (select pono from ws_po_steps where step = 4 and status = 'Done');
    insert into ws_po_log(pono, by_, kind, note) select pono, coalesce(p_by,''), 'transit', p_tno || ' · ' || (p_v->>'vehicle_no') from ws_po where trip_no = p_tno and party_code = f->>'party_code';
    delete from ws_ready_list where party_code = f->>'party_code';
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
declare s record;
begin
  update ws_trip set status = 'Cancelled' where tno = p_tno and status = 'Open';
  if not found then raise exception 'Trip open nahi hai'; end if;
  for s in select * from ws_trip_suppliers where tno = p_tno and party_code <> '' loop
    insert into ws_ready_list(party_code, party_name, weight, updated_by) values (s.party_code, s.party_name, s.weight, coalesce(p_by,'')) on conflict (party_code) do nothing;
  end loop;
  update ws_po set trip_no = '', stage = '' where trip_no = p_tno;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'cancel', '');
  return jsonb_build_object('tno', p_tno);
end $$;
