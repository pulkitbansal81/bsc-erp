-- v53: FMS-1 step 4 (Fill weight supplier-wise) + FMS-2 "Purchase FMS: Ready to Delivery" (lorry trip, steps 0–7)
--  Har step: doer + planned time → done par actual + delay. Future: person-wise delay scores.
alter table ws_po add column if not exists trip_no text not null default '';

create table if not exists ws_trip (
  tno text primary key,
  status text not null default 'Open',        -- Open | Closed | Cancelled
  vehicle_no text not null default '',
  driver_no text not null default '',
  rate numeric,
  comments text not null default '',
  qc_result text not null default '',         -- '' | Pass | Fail
  dspo_sno text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists ws_trip_suppliers (
  tno text not null references ws_trip(tno) on delete cascade,
  party_code text not null,
  party_name text not null default '',
  weight numeric not null default 0,
  crossing boolean not null default false,
  included boolean not null default true,
  primary key (tno, party_code)
);
create table if not exists ws_trip_steps (
  tno text not null references ws_trip(tno) on delete cascade,
  step int not null,
  name text not null default '',
  planned_at timestamptz,
  actual_at timestamptz,
  status text not null default 'Pending',     -- Pending | Done | Skipped
  delay_secs bigint not null default 0,
  done_by text not null default '',
  note text not null default '',
  primary key (tno, step)
);
create table if not exists ws_trip_log (
  id bigserial primary key,
  tno text not null references ws_trip(tno) on delete cascade,
  at timestamptz not null default now(),
  by_ text not null default '',
  kind text not null default '',
  note text not null default ''
);

-- PO step 4 row: Ready / Half Ready hote hi (planned = +4 working hrs)
create or replace function ws_po_ensure_step4(p_pono text) returns void language plpgsql as $$
begin
  insert into ws_po_steps(pono, step, name, planned_at, status) values (p_pono, 4, 'Fill weight supplier-wise', ws_work_add(now(), 4), 'Pending')
  on conflict (pono, step) do nothing;
end $$;
-- backfill existing ready POs
do $$ declare r record; begin
  for r in select pono from ws_po where status = 'Open' and ready_status in ('Ready','Half Ready') loop perform ws_po_ensure_step4(r.pono); end loop;
end $$;

create or replace function ws_po_ready(p_pono text, p_status text, p_ready jsonb, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nowts timestamptz := now(); ids bigint[];
begin
  if p_status not in ('Pending','Half Ready','Ready') then raise exception 'Status galat'; end if;
  if not exists (select 1 from ws_po where pono = p_pono and status = 'Open') then raise exception 'PO open nahi hai'; end if;
  if exists (select 1 from ws_po where pono = p_pono and trip_no <> '') then raise exception 'Ye PO lorry trip (%) mein hai — status wahin se chalega', (select trip_no from ws_po where pono = p_pono); end if;
  if p_status = 'Ready' then
    update ws_po_items set ready = true where pono = p_pono;
    update ws_po_steps set actual_at = coalesce(actual_at, nowts), status = 'Done', delay_secs = ws_delay_secs(planned_at, coalesce(actual_at, nowts)), done_by = case when done_by = '' then coalesce(p_by,'') else done_by end, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Ready', next_followup = null where pono = p_pono;
    perform ws_po_ensure_step4(p_pono);
  elsif p_status = 'Half Ready' then
    select coalesce(array_agg((x)::bigint), '{}') into ids from jsonb_array_elements_text(coalesce(p_ready,'[]'::jsonb)) x;
    update ws_po_items set ready = (id = any(ids)) where pono = p_pono;
    update ws_po_steps set status = 'Pending', actual_at = null, delay_secs = 0, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Half Ready' where pono = p_pono;
    perform ws_po_ensure_step4(p_pono);
  else
    update ws_po_items set ready = false where pono = p_pono;
    update ws_po_steps set status = 'Pending', actual_at = null, delay_secs = 0, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Pending' where pono = p_pono;
    delete from ws_po_steps where pono = p_pono and step = 4 and status = 'Pending';
  end if;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'ready', p_status || case when coalesce(p_note,'') <> '' then ' · ' || p_note else '' end);
  return jsonb_build_object('pono', p_pono, 'ready_status', p_status);
end $$;

-- PO items edit (dispatch slip sync etc.) — jab tak PO Open hai
create or replace function ws_po_edit_items(p_pono text, p_items jsonb, p_by text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; inm text; n int := 0; old_ text;
begin
  if not exists (select 1 from ws_po where pono = p_pono and status = 'Open') then raise exception 'PO open nahi hai'; end if;
  select string_agg(item_name || ' ×' || qty, ', ') into old_ from ws_po_items where pono = p_pono;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) > 0 then n := n + 1; end if;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek item chahiye'; end if;
  delete from ws_po_items where pono = p_pono;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_po_items(pono, item_code, item_name, qty, unit, ready) values (p_pono, it->>'item_code', inm, (it->>'qty')::numeric, coalesce(nullif(it->>'unit',''),'Box'), coalesce((it->>'ready')::boolean, true));
  end loop;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'edit', coalesce(p_note,'') || ' · pehle: ' || coalesce(old_,''));
  return jsonb_build_object('pono', p_pono);
end $$;

-- ===== FMS-2: trip =====
-- step 0 Make order ready list (create) · 1 Price try for lorry (+2 wh) · 2 Book lorry (+2 wh) · 3 Take dispatch slips (+1 day)
-- 4 Print DSPO (+1 day) · 5 Receive goods & QC (step2 + 4 days) · 6 Report problem to factory (step5 + 1 day, sirf Fail) · 7 Convert PO → purchase voucher & close (step5 + 1 day)
create or replace function ws_trip_create(p_v jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tno_ text; sp jsonb; pn text; nowts timestamptz := now(); n int := 0; npo int;
begin
  perform pg_advisory_xact_lock(hashtext('ws_trip'));
  tno_ := ws_next_no('TR');
  insert into ws_trip(tno, comments, created_by, created_at) values (tno_, coalesce(p_v->>'comments',''), coalesce(p_by,''), nowts);
  for sp in select * from jsonb_array_elements(coalesce(p_v->'suppliers','[]'::jsonb)) loop
    select name into pn from ws_parties where code = sp->>'party_code';
    if pn is null then raise exception 'Supplier nahi mila: %', sp->>'party_code'; end if;
    select count(*) into npo from ws_po where status = 'Open' and trip_no = '' and party_code = sp->>'party_code' and ready_status in ('Ready','Half Ready');
    if npo = 0 then raise exception '% ka koi ready PO nahi (ya pehle se trip mein hai)', pn; end if;
    insert into ws_trip_suppliers(tno, party_code, party_name, weight) values (tno_, sp->>'party_code', pn, coalesce((sp->>'weight')::numeric,0));
    update ws_po set trip_no = tno_ where status = 'Open' and trip_no = '' and party_code = sp->>'party_code' and ready_status in ('Ready','Half Ready');
    -- PO step 4 done
    update ws_po_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = 'Weight ' || coalesce(sp->>'weight','0') || ' · ' || tno_
      where step = 4 and pono in (select pono from ws_po where trip_no = tno_ and party_code = sp->>'party_code');
    insert into ws_po_log(pono, by_, kind, note) select pono, coalesce(p_by,''), 'ready-list', tno_ || ' · weight ' || coalesce(sp->>'weight','0') from ws_po where trip_no = tno_ and party_code = sp->>'party_code';
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek supplier chuno'; end if;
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

create or replace function ws_trip_step_done(p_tno text, p_step int, p_by text, p_note text) returns timestamptz language plpgsql as $$
declare s ws_trip_steps; nowts timestamptz := now();
begin
  select * into s from ws_trip_steps where tno = p_tno and step = p_step;
  if s.tno is null then raise exception 'Trip nahi mila'; end if;
  if s.status = 'Done' then raise exception 'Step % pehle hi Done hai', p_step; end if;
  if p_step > 1 and not exists (select 1 from ws_trip_steps where tno = p_tno and step = p_step - 1 and status in ('Done','Skipped')) then raise exception 'Pehle step % karo', p_step - 1; end if;
  update ws_trip_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = coalesce(p_note,'') where tno = p_tno and step = p_step;
  return nowts;
end $$;

create or replace function ws_trip_price(p_tno text, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  t := ws_trip_step_done(p_tno, 1, p_by, p_note);
  update ws_trip_steps set planned_at = ws_work_add(t, 2) where tno = p_tno and step = 2;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'price', coalesce(p_note,''));
  return jsonb_build_object('tno', p_tno);
end $$;

-- step 2: book lorry — factories (included + crossing), vehicle, driver, rate, comments → POs In Transit
create or replace function ws_trip_book(p_tno text, p_v jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz; f jsonb; inc boolean; n int := 0;
begin
  if coalesce(p_v->>'vehicle_no','') = '' then raise exception 'Vehicle number likho'; end if;
  for f in select * from jsonb_array_elements(coalesce(p_v->'factories','[]'::jsonb)) loop
    inc := coalesce((f->>'included')::boolean, true);
    update ws_trip_suppliers set included = inc, crossing = coalesce((f->>'crossing')::boolean, false) where tno = p_tno and party_code = f->>'party_code';
    if not inc then
      update ws_po set trip_no = '' where trip_no = p_tno and party_code = f->>'party_code';
      update ws_po_steps set status = 'Pending', actual_at = null, delay_secs = 0, note = 'Trip ' || p_tno || ' se hataya' where step = 4 and pono in (select pono from ws_po where party_code = f->>'party_code' and trip_no = '' and status = 'Open' and ready_status in ('Ready','Half Ready'));
    else n := n + 1; end if;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek factory include karo'; end if;
  t := ws_trip_step_done(p_tno, 2, p_by, coalesce(p_v->>'comments',''));
  update ws_trip set vehicle_no = p_v->>'vehicle_no', driver_no = coalesce(p_v->>'driver_no',''), rate = (p_v->>'rate')::numeric, comments = coalesce(p_v->>'comments', comments) where tno = p_tno;
  update ws_trip_steps set planned_at = t + interval '1 day' where tno = p_tno and step = 3;
  update ws_trip_steps set planned_at = t + interval '4 days' where tno = p_tno and step = 5;
  update ws_po set stage = 'In Transit' where trip_no = p_tno;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'book', 'Lorry ' || (p_v->>'vehicle_no') || ' · driver ' || coalesce(p_v->>'driver_no','') || ' · rate ' || coalesce(p_v->>'rate',''));
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_slips(p_tno text, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  t := ws_trip_step_done(p_tno, 3, p_by, p_note);
  update ws_trip_steps set planned_at = t + interval '1 day' where tno = p_tno and step = 4;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'slips', coalesce(p_note,''));
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_print(p_tno text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sno text;
begin
  select dspo_sno into sno from ws_trip where tno = p_tno;
  if sno is null then raise exception 'Trip nahi mila'; end if;
  if sno = '' then sno := ws_next_no('DS'); update ws_trip set dspo_sno = sno where tno = p_tno; end if;
  if exists (select 1 from ws_trip_steps where tno = p_tno and step = 4 and status = 'Pending') then perform ws_trip_step_done(p_tno, 4, p_by, 'DSPO ' || sno); end if;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'print', 'DSPO ' || sno);
  return jsonb_build_object('tno', p_tno, 'sno', sno);
end $$;

create or replace function ws_trip_qc(p_tno text, p_result text, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  if p_result not in ('Pass','Fail') then raise exception 'QC result Pass ya Fail'; end if;
  t := ws_trip_step_done(p_tno, 5, p_by, p_result || case when coalesce(p_note,'') <> '' then ' · ' || p_note else '' end);
  update ws_trip set qc_result = p_result where tno = p_tno;
  if p_result = 'Fail' then
    update ws_trip_steps set planned_at = t + interval '1 day' where tno = p_tno and step = 6;
  else
    update ws_trip_steps set status = 'Skipped', note = 'QC pass' where tno = p_tno and step = 6;
  end if;
  update ws_trip_steps set planned_at = t + interval '1 day' where tno = p_tno and step = 7;
  update ws_po set stage = 'Received' where trip_no = p_tno;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'qc', p_result || ' · ' || coalesce(p_note,''));
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_problem(p_tno text, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform ws_trip_step_done(p_tno, 6, p_by, p_note);
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'problem', coalesce(p_note,''));
  return jsonb_build_object('tno', p_tno);
end $$;

-- step 7: purchase voucher(s) ban chuke → POs close, trip close
create or replace function ws_trip_close(p_tno text, p_vnos text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform ws_trip_step_done(p_tno, 7, p_by, 'Purchase voucher: ' || coalesce(p_vnos,''));
  update ws_po set status = 'Closed', stage = 'Received' where trip_no = p_tno and status = 'Open';
  insert into ws_po_log(pono, by_, kind, note) select pono, coalesce(p_by,''), 'close', p_tno || ' · ' || coalesce(p_vnos,'') from ws_po where trip_no = p_tno;
  update ws_trip set status = 'Closed' where tno = p_tno;
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'close', coalesce(p_vnos,''));
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_cancel(p_tno text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update ws_trip set status = 'Cancelled' where tno = p_tno and status = 'Open';
  if not found then raise exception 'Trip open nahi hai'; end if;
  update ws_po set trip_no = '', stage = '' where trip_no = p_tno;
  update ws_po_steps s set status = 'Pending', actual_at = null, delay_secs = 0, note = 'Trip cancel' from ws_po p where s.pono = p.pono and s.step = 4 and p.status = 'Open' and p.ready_status in ('Ready','Half Ready') and s.note like '%' || p_tno || '%';
  insert into ws_trip_log(tno, by_, kind, note) values (p_tno, coalesce(p_by,''), 'cancel', '');
  return jsonb_build_object('tno', p_tno);
end $$;

create or replace function ws_trip_list(p_limit int default 200)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object(
    'suppliers', (select coalesce(jsonb_agg(to_jsonb(s) order by s.party_name), '[]'::jsonb) from ws_trip_suppliers s where s.tno = t.tno),
    'pos', (select coalesce(jsonb_agg((to_jsonb(p) || jsonb_build_object('items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]'::jsonb) from ws_po_items i where i.pono = p.pono))) order by p.pono), '[]'::jsonb) from ws_po p where p.trip_no = t.tno),
    'steps', (select coalesce(jsonb_agg(to_jsonb(s) order by s.step), '[]'::jsonb) from ws_trip_steps s where s.tno = t.tno),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', l.by_, 'kind', l.kind, 'note', l.note) order by l.at desc), '[]'::jsonb) from ws_trip_log l where l.tno = t.tno)
  ) order by t.created_at desc), '[]'::jsonb)
  from (select * from ws_trip order by created_at desc limit p_limit) t;
$$;
