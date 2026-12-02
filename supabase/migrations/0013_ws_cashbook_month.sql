-- v49.1: cash book — bina opening ke purana history mat jodo (9.49L surprise), aur poora month ek call mein (date change instant)
create or replace function ws_cashbook(p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ob record; op numeric := 0; from_d date; net numeric := 0; rows_ jsonb; tin numeric; tout numeric;
begin
  select odate, amount into ob from ws_cash_opening where odate <= p_date order by odate desc limit 1;
  if ob.odate is not null then op := ob.amount; from_d := ob.odate; else from_d := p_date; end if; -- opening set nahi → sirf aaj ka din
  if from_d <= p_date - 1 then
    select coalesce(sum(case when kind = 'IN' then amount else -amount end),0) into net from ws_cash_entries(from_d, p_date - 1);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('t', etime, 'kind', kind, 'who', who, 'detail', detail, 'by', by_, 'amount', amount, 'ref', ref, 'src', src) order by etime, ref), '[]'::jsonb),
         coalesce(sum(case when kind = 'IN' then amount end),0), coalesce(sum(case when kind = 'OUT' then amount end),0)
    into rows_, tin, tout from ws_cash_entries(p_date, p_date);
  return jsonb_build_object('date', p_date, 'opening', op + net, 'open_set', ob.amount, 'open_from', ob.odate, 'rows', rows_,
                            'tot_in', tin, 'tot_out', tout, 'closing', op + net + tin - tout,
                            'openings', (select coalesce(jsonb_agg(jsonb_build_object('date', odate, 'amount', amount, 'by', created_by) order by odate desc), '[]'::jsonb) from (select * from ws_cash_opening order by odate desc limit 8) o));
end $$;

-- poore range ki entries + range ke pehle din ka opening + saari set openings (client din-wise khud nikalta hai)
create or replace function ws_cashbook_range(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ob record; op numeric := 0; from_d date; net numeric := 0;
begin
  select odate, amount into ob from ws_cash_opening where odate <= p_from order by odate desc limit 1;
  if ob.odate is not null then op := ob.amount; from_d := ob.odate; else from_d := p_from; end if;
  if from_d <= p_from - 1 then
    select coalesce(sum(case when kind = 'IN' then amount else -amount end),0) into net from ws_cash_entries(from_d, p_from - 1);
  end if;
  return jsonb_build_object('from', p_from, 'to', p_to, 'opening_at_from', op + net, 'open_from', ob.odate,
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('d', edate, 't', etime, 'kind', kind, 'who', who, 'detail', detail, 'by', by_, 'amount', amount, 'ref', ref, 'src', src) order by edate, etime, ref), '[]'::jsonb) from ws_cash_entries(p_from, p_to)),
    'openings', (select coalesce(jsonb_agg(jsonb_build_object('date', odate, 'amount', amount, 'by', created_by) order by odate desc), '[]'::jsonb) from ws_cash_opening));
end $$;

-- retail transfer ka time HH:MI
create or replace function ws_cash_entries(p_from date, p_to date)
returns table (edate date, etime text, kind text, who text, detail text, by_ text, amount numeric, ref text, src text)
language sql stable security definer set search_path = public as $$
  select p.pdate, to_char(p.created_at at time zone 'Asia/Kolkata','HH24:MI'), case when p.direction = 'IN' then 'IN' else 'OUT' end,
         p.party_name, coalesce(nullif(p.notes,''),''), p.created_by, p.amount, p.pno, 'ws_pay'
  from ws_payments p
  where p.status = 'Active' and p.source = 'Cash' and p.direction in ('IN','OUT') and p.check_status = 'Approved'
    and p.pdate between p_from and p_to
  union all
  select e.edate, to_char(e.created_at at time zone 'Asia/Kolkata','HH24:MI'), 'OUT', e.category, e.detail, e.created_by, e.amount, e.eno, 'ws_exp'
  from ws_expenses e
  where e.status = 'Active' and e.source = 'Cash' and e.edate between p_from and p_to
  union all
  select left(r.vals->>1,10)::date, left(right(coalesce(r.vals->>7,''),8),5), 'IN',
         'Branch cash — ' || coalesce(r.vals->>6,''), coalesce(nullif(r.vals->>4,''),'') || case when coalesce(r.vals->>8,'') <> '' then ' · ' || (r.vals->>8) else '' end,
         coalesce(r.vals->>6,''), (r.vals->>2)::numeric, r.vals->>0, 'retail_xfer'
  from erp_rows r
  where r.tab = 'Expenses' and (r.vals->>3) ~* 'wsale' and coalesce(r.vals->>5,'') = 'Cash' and coalesce(r.vals->>9,'') <> 'Pending'
    and left(r.vals->>1,10) ~ '^\d{4}-\d{2}-\d{2}$' and left(r.vals->>1,10)::date between p_from and p_to;
$$;
