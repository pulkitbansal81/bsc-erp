-- v53.2: weight bharte hi FMS-2 (trip) auto start — agar koi open trip jiska lorry abhi book nahi hua (step 2 pending) na ho
create or replace function ws_po_weight(p_party text, p_weight numeric, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pn text; nowts timestamptz := now(); n int; tno_ text := '';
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
  -- FMS-2 auto start
  if not exists (select 1 from ws_trip t join ws_trip_steps s on s.tno = t.tno and s.step = 2 where t.status = 'Open' and s.status = 'Pending') then
    tno_ := (ws_trip_create(jsonb_build_object('comments', 'Auto — ' || pn || ' ' || p_weight || 'T ready'), p_by))->>'tno';
  end if;
  return jsonb_build_object('party_code', p_party, 'weight', p_weight, 'tno', tno_);
end $$;
