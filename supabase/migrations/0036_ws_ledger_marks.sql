-- v73: ledger entry mark (green tick, Tally jaisa) — per party per ref
create table if not exists ws_ledger_marks (
  party_code text not null,
  ref text not null,
  marked_by text not null default '',
  marked_at timestamptz not null default now(),
  primary key (party_code, ref)
);
create or replace function ws_ledger_mark(p_party text, p_ref text, p_on boolean, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_on then
    insert into ws_ledger_marks(party_code, ref, marked_by) values (p_party, p_ref, coalesce(p_by,''))
    on conflict (party_code, ref) do update set marked_by = excluded.marked_by, marked_at = now();
  else
    delete from ws_ledger_marks where party_code = p_party and ref = p_ref;
  end if;
  return jsonb_build_object('ref', p_ref, 'marked', p_on);
end $$;

create or replace function ws_party_ledger(p_party text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x.d, x.created_at), '[]'::jsonb) from (
    select y.*, (m.ref is not null) as marked, coalesce(m.marked_by,'') as marked_by from (
    select v.vno as ref, v.vtype as kind, v.vdate as d, v.grand_total as amt, '' as source, v.notes, v.created_at, 'Approved' as check_status,
           case when v.vtype = 'SALE' then v.grand_total when v.vtype = 'SRETURN' then -v.grand_total
                when v.vtype = 'PURCHASE' then -v.grand_total else 0 end as delta
    from ws_vouchers v
    where v.party_code = p_party and v.status = 'Active' and v.vtype in ('SALE','SRETURN','PURCHASE')
    union all
    select p.pno,
           case p.direction when 'IN' then 'RECEIPT' when 'OUT' then 'PAYMENT' when 'REBATE' then 'REBATE' else p.direction end,
           p.pdate, p.amount, (p.source || case when p.source_detail<>'' then ' · '||p.source_detail else '' end), p.notes, p.created_at, p.check_status,
           case when p.check_status <> 'Approved' then 0
                when p.direction in ('IN','REBATE') then -p.amount else p.amount end
    from ws_payments p where p.party_code = p_party and p.status = 'Active'
    union all
    select j.jno, 'JOURNAL', j.jdate, j.amount, '', j.notes, j.created_at, 'Approved',
           case when j.direction = 'DR' then j.amount else -j.amount end
    from ws_journal j where j.party_code = p_party and j.status = 'Active'
    ) y left join ws_ledger_marks m on m.party_code = p_party and m.ref = y.ref
  ) x
$$;
