-- v52: Purchase Orders (FMS step 0–3)
--  step 0 Create PO · step 1 Issue PO to supplier (+2 working hrs) · step 2 Followup (T-1 10:00) · step 3 Order ready confirmation
create table if not exists ws_holidays (hdate date primary key, note text not null default '');

create table if not exists ws_po (
  pono text primary key,
  podate date not null default current_date,
  party_code text not null,
  party_name text not null default '',
  self_notes text not null default '',
  supplier_notes text not null default '',
  lead_days int,
  ready_status text not null default 'Pending',   -- Pending | Half Ready | Ready
  status text not null default 'Open',            -- Open | Cancelled | Closed
  next_followup date,
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists ws_po_items (
  id bigserial primary key,
  pono text not null references ws_po(pono) on delete cascade,
  item_code text not null,
  item_name text not null default '',
  qty numeric not null,
  unit text not null default 'Box',
  ready boolean not null default false
);
create index if not exists ws_po_items_pono_idx on ws_po_items(pono);
create table if not exists ws_po_steps (
  pono text not null references ws_po(pono) on delete cascade,
  step int not null,
  name text not null default '',
  planned_at timestamptz,
  actual_at timestamptz,
  status text not null default 'Pending',         -- Pending | Done | Skipped
  delay_secs bigint not null default 0,
  done_by text not null default '',
  note text not null default '',
  primary key (pono, step)
);
create table if not exists ws_po_log (
  id bigserial primary key,
  pono text not null references ws_po(pono) on delete cascade,
  at timestamptz not null default now(),
  by_ text not null default '',
  kind text not null default '',                  -- followup | ready | issue | create | cancel
  note text not null default ''
);

-- working hours: 10:00–18:00 IST, Sunday + ws_holidays skip
create or replace function ws_is_off(p_d date) returns boolean language sql stable as $$
  select extract(dow from p_d) = 0 or exists (select 1 from ws_holidays h where h.hdate = p_d);
$$;
create or replace function ws_work_add(p_from timestamptz, p_hours numeric)
returns timestamptz language plpgsql stable as $$
declare t timestamp := p_from at time zone 'Asia/Kolkata'; rem interval := make_interval(secs => p_hours * 3600); avail interval; d date;
begin
  loop
    d := t::date;
    if ws_is_off(d) or t::time >= time '18:00' then t := (d + 1) + time '10:00'; continue; end if;
    if t::time < time '10:00' then t := d + time '10:00'; end if;
    avail := (d + time '18:00') - t;
    if rem <= avail then t := t + rem; exit; end if;
    rem := rem - avail; t := (d + 1) + time '10:00';
  end loop;
  return t at time zone 'Asia/Kolkata';
end $$;
-- next working day (skip off days) at given time
create or replace function ws_work_day_at(p_d date, p_t time)
returns timestamptz language plpgsql stable as $$
declare d date := p_d;
begin
  while ws_is_off(d) loop d := d + 1; end loop;
  return (d + p_t) at time zone 'Asia/Kolkata';
end $$;
create or replace function ws_delay_secs(p_planned timestamptz, p_actual timestamptz) returns bigint language sql immutable as $$
  select case when p_planned is null or p_actual <= p_planned then 0 else extract(epoch from (p_actual - p_planned))::bigint end;
$$;

-- STEP 0: create
create or replace function ws_po_create(p_v jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pono_ text; pn text; it jsonb; inm text; n int := 0; nowts timestamptz := now();
begin
  perform pg_advisory_xact_lock(hashtext('ws_po'));
  select name into pn from ws_parties where code = p_v->>'party_code' and status = 'Active';
  if pn is null then raise exception 'Supplier nahi mila — Party Master mein add karo'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) > 0 then n := n + 1; end if;
  end loop;
  if n = 0 then raise exception 'Kam se kam ek item chahiye'; end if;
  pono_ := ws_next_no('PO');
  insert into ws_po(pono, podate, party_code, party_name, self_notes, supplier_notes, created_by, created_at)
  values (pono_, coalesce((p_v->>'podate')::date, current_date), p_v->>'party_code', pn, coalesce(p_v->>'self_notes',''), coalesce(p_v->>'supplier_notes',''), coalesce(p_v->>'created_by',''), nowts);
  for it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 then continue; end if;
    select name into inm from ws_items where code = it->>'item_code';
    if inm is null then raise exception 'Item nahi mila: %', coalesce(it->>'item_code','?'); end if;
    insert into ws_po_items(pono, item_code, item_name, qty, unit) values (pono_, it->>'item_code', inm, (it->>'qty')::numeric, coalesce(nullif(it->>'unit',''),'Box'));
  end loop;
  insert into ws_po_steps(pono, step, name, planned_at, actual_at, status, done_by) values
    (pono_, 0, 'Create PO', nowts, nowts, 'Done', coalesce(p_v->>'created_by','')),
    (pono_, 1, 'Issue PO to supplier', ws_work_add(nowts, 2), null, 'Pending', ''),
    (pono_, 2, 'Followup with supplier', null, null, 'Pending', ''),
    (pono_, 3, 'Order ready confirmation', null, null, 'Pending', '');
  insert into ws_po_log(pono, by_, kind, note) values (pono_, coalesce(p_v->>'created_by',''), 'create', '');
  return jsonb_build_object('pono', pono_);
end $$;

-- STEP 1: issued, lead time
create or replace function ws_po_issue(p_pono text, p_lead int, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s ws_po_steps; nowts timestamptz := now(); d1 date;
begin
  select * into s from ws_po_steps where pono = p_pono and step = 1;
  if s.pono is null then raise exception 'PO nahi mila'; end if;
  if s.status = 'Done' then raise exception 'Step 1 pehle hi Done hai'; end if;
  if p_lead is null or p_lead < 0 then raise exception 'Lead time (days) likho'; end if;
  update ws_po_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = 'Lead time ' || p_lead || ' din'
  where pono = p_pono and step = 1;
  d1 := (nowts at time zone 'Asia/Kolkata')::date;
  if p_lead = 0 then
    update ws_po_steps set status = 'Skipped', note = 'Lead time 0 — maal ready' where pono = p_pono and step = 2;
    update ws_po_steps set planned_at = nowts where pono = p_pono and step = 3;
    update ws_po set lead_days = 0, next_followup = null where pono = p_pono;
  else
    update ws_po_steps set planned_at = ws_work_day_at(d1 + greatest(p_lead - 1, 0), time '10:00') where pono = p_pono and step = 2;
    update ws_po_steps set planned_at = ws_work_day_at(d1 + p_lead, time '10:00') where pono = p_pono and step = 3;
    update ws_po set lead_days = p_lead, next_followup = d1 + greatest(p_lead - 1, 0) where pono = p_pono;
  end if;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'issue', 'Lead time ' || p_lead || ' din');
  return jsonb_build_object('pono', p_pono);
end $$;

-- STEP 2: followup (pehli baar Done; aage ki followups log + next date)
create or replace function ws_po_followup(p_pono text, p_note text, p_next date, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s ws_po_steps; nowts timestamptz := now();
begin
  select * into s from ws_po_steps where pono = p_pono and step = 2;
  if s.pono is null then raise exception 'PO nahi mila'; end if;
  if not exists (select 1 from ws_po_steps where pono = p_pono and step = 1 and status = 'Done') then raise exception 'Pehle Step 1 (Issue PO) karo'; end if;
  if s.status = 'Pending' then
    update ws_po_steps set actual_at = nowts, status = 'Done', delay_secs = ws_delay_secs(planned_at, nowts), done_by = coalesce(p_by,''), note = coalesce(p_note,'') where pono = p_pono and step = 2;
  end if;
  update ws_po set next_followup = p_next where pono = p_pono;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'followup', coalesce(p_note,'') || case when p_next is not null then ' · agli followup ' || to_char(p_next,'DD/MM/YYYY') else '' end);
  return jsonb_build_object('pono', p_pono);
end $$;

-- STEP 3: ready status. p_status Pending|Half Ready|Ready; p_ready = item ids (Half Ready)
create or replace function ws_po_ready(p_pono text, p_status text, p_ready jsonb, p_note text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nowts timestamptz := now(); ids bigint[];
begin
  if p_status not in ('Pending','Half Ready','Ready') then raise exception 'Status galat'; end if;
  if not exists (select 1 from ws_po where pono = p_pono and status = 'Open') then raise exception 'PO open nahi hai'; end if;
  if p_status = 'Ready' then
    update ws_po_items set ready = true where pono = p_pono;
    update ws_po_steps set actual_at = coalesce(actual_at, nowts), status = 'Done', delay_secs = ws_delay_secs(planned_at, coalesce(actual_at, nowts)), done_by = case when done_by = '' then coalesce(p_by,'') else done_by end, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Ready', next_followup = null where pono = p_pono;
  elsif p_status = 'Half Ready' then
    select coalesce(array_agg((x)::bigint), '{}') into ids from jsonb_array_elements_text(coalesce(p_ready,'[]'::jsonb)) x;
    update ws_po_items set ready = (id = any(ids)) where pono = p_pono;
    update ws_po_steps set status = 'Pending', actual_at = null, delay_secs = 0, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Half Ready' where pono = p_pono;
  else
    update ws_po_items set ready = false where pono = p_pono;
    update ws_po_steps set status = 'Pending', actual_at = null, delay_secs = 0, note = coalesce(p_note,'') where pono = p_pono and step = 3;
    update ws_po set ready_status = 'Pending' where pono = p_pono;
  end if;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'ready', p_status || case when coalesce(p_note,'') <> '' then ' · ' || p_note else '' end);
  return jsonb_build_object('pono', p_pono, 'ready_status', p_status);
end $$;

create or replace function ws_po_cancel(p_pono text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update ws_po set status = 'Cancelled' where pono = p_pono and status = 'Open';
  if not found then raise exception 'PO open nahi hai'; end if;
  insert into ws_po_log(pono, by_, kind, note) values (p_pono, coalesce(p_by,''), 'cancel', '');
  return jsonb_build_object('pono', p_pono);
end $$;

create or replace function ws_po_list(p_limit int default 300)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]'::jsonb) from ws_po_items i where i.pono = p.pono),
    'steps', (select coalesce(jsonb_agg(to_jsonb(s) order by s.step), '[]'::jsonb) from ws_po_steps s where s.pono = p.pono),
    'log',   (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', l.by_, 'kind', l.kind, 'note', l.note) order by l.at desc), '[]'::jsonb) from ws_po_log l where l.pono = p.pono)
  ) order by p.created_at desc), '[]'::jsonb)
  from (select * from ws_po order by created_at desc limit p_limit) p;
$$;
