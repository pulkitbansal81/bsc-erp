-- v64: journal (misc) entries in party ledger (Admin) + party delete (sirf unused)
create table if not exists ws_journal (
  jno text primary key,
  jdate date not null default current_date,
  party_code text not null,
  party_name text not null default '',
  amount numeric not null,
  direction text not null,            -- DR = dealer se lena (+) | CR = dealer ko dena (−)
  notes text not null default '',
  status text not null default 'Active',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ws_journal_party_idx on ws_journal(party_code);

create or replace function ws_journal_post(p_v jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pn text; j text; d text := upper(coalesce(p_v->>'direction','DR'));
begin
  select name into pn from ws_parties where code = p_v->>'party_code';
  if pn is null then raise exception 'Party nahi mili'; end if;
  if d not in ('DR','CR') then raise exception 'Direction DR ya CR'; end if;
  if coalesce((p_v->>'amount')::numeric,0) <= 0 then raise exception 'Amount likho'; end if;
  if coalesce(trim(p_v->>'notes'),'') = '' then raise exception 'Narration zaroori hai'; end if;
  j := ws_next_no('JV');
  insert into ws_journal(jno, jdate, party_code, party_name, amount, direction, notes, created_by)
  values (j, coalesce((p_v->>'jdate')::date, current_date), p_v->>'party_code', pn, (p_v->>'amount')::numeric, d, trim(p_v->>'notes'), coalesce(p_by,''));
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'journal', j, pn || ' ' || d || ' ' || (p_v->>'amount') || ' · ' || trim(p_v->>'notes'));
  return jsonb_build_object('jno', j);
end $$;
create or replace function ws_journal_cancel(p_jno text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update ws_journal set status = 'Cancelled' where jno = p_jno and status = 'Active';
  if not found then raise exception 'Entry nahi mili'; end if;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'journal-cancel', p_jno, '');
  return jsonb_build_object('jno', p_jno);
end $$;

create or replace function ws_party_ledger(p_party text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x.d, x.created_at), '[]'::jsonb) from (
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
  ) x
$$;

create or replace function ws_party_balances()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) from (
    select p.code, p.opening_balance + coalesce(v.d, 0) + coalesce(pay.d, 0) + coalesce(jr.d, 0) as balance
    from ws_parties p
    left join (
      select party_code, sum(case when vtype = 'SALE' then grand_total when vtype = 'SRETURN' then -grand_total
                                  when vtype = 'PURCHASE' then -grand_total else 0 end) as d
      from ws_vouchers where status = 'Active' group by party_code
    ) v on v.party_code = p.code
    left join (
      select party_code, sum(case when direction in ('IN','REBATE') then -amount else amount end) as d
      from ws_payments where status = 'Active' and check_status = 'Approved' group by party_code
    ) pay on pay.party_code = p.code
    left join (
      select party_code, sum(case when direction = 'DR' then amount else -amount end) as d
      from ws_journal where status = 'Active' group by party_code
    ) jr on jr.party_code = p.code
  ) x
$$;

create or replace function ws_party_delete(p_code text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; used text := '';
begin
  select name into nm from ws_parties where code = p_code;
  if nm is null then raise exception 'Party nahi mili'; end if;
  if p_code in ('BSCL','BSHR') then raise exception 'Retail branch dealer delete nahi ho sakta'; end if;
  if exists (select 1 from ws_vouchers where party_code = p_code) then used := used || 'voucher, '; end if;
  if exists (select 1 from ws_payments where party_code = p_code) then used := used || 'payment, '; end if;
  if exists (select 1 from ws_journal where party_code = p_code) then used := used || 'journal, '; end if;
  if exists (select 1 from ws_po where party_code = p_code) then used := used || 'purchase order, '; end if;
  if exists (select 1 from ws_trip_suppliers where party_code = p_code) then used := used || 'lorry trip, '; end if;
  if coalesce((select opening_balance from ws_parties where code = p_code),0) <> 0 then used := used || 'opening balance, '; end if;
  if used <> '' then raise exception '"%" delete nahi ho sakti — entry hai: %', nm, rtrim(used, ', '); end if;
  delete from ws_parties where code = p_code;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'party-delete', p_code, nm);
  return jsonb_build_object('code', p_code, 'name', nm);
end $$;
