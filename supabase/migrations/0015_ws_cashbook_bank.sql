-- v50.1: cash book mein Bank / GPay / NEFT / Cheque / Card entries bhi (alag section, cash balance mein nahi)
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
    'bank', (select coalesce(jsonb_agg(x order by x->>'d', x->>'t', x->>'ref'), '[]'::jsonb) from (
        select jsonb_build_object('d', p.pdate, 't', to_char(p.created_at at time zone 'Asia/Kolkata','HH24:MI'), 'kind', case when p.direction = 'IN' then 'IN' else 'OUT' end,
                                  'who', p.party_name, 'source', p.source, 'detail', trim(both ' · ' from coalesce(p.source_detail,'') || case when coalesce(p.notes,'') <> '' then ' · ' || p.notes else '' end),
                                  'by', p.created_by, 'amount', p.amount, 'ref', p.pno, 'check', p.check_status, 'src', 'ws_pay') x
        from ws_payments p where p.status = 'Active' and p.source <> 'Cash' and p.direction in ('IN','OUT') and p.pdate between p_from and p_to
        union all
        select jsonb_build_object('d', e.edate, 't', to_char(e.created_at at time zone 'Asia/Kolkata','HH24:MI'), 'kind', 'OUT', 'who', e.category, 'source', e.source,
                                  'detail', trim(both ' · ' from coalesce(e.detail,'') || case when coalesce(e.notes,'') <> '' then ' · ' || e.notes else '' end),
                                  'by', e.created_by, 'amount', e.amount, 'ref', e.eno, 'check', 'Approved', 'src', 'ws_exp')
        from ws_expenses e where e.status = 'Active' and e.source <> 'Cash' and e.edate between p_from and p_to) q(x)),
    'openings', (select coalesce(jsonb_agg(jsonb_build_object('date', odate, 'amount', amount, 'by', created_by) order by odate desc), '[]'::jsonb) from ws_cash_opening));
end $$;
