-- v111: cheque register — branch tag (Wholesale / BSHR / BSCL), present-date change, cancel (reason mandatory)
alter table cheque_status add column if not exists tag text;          -- null = default (origin/branch se)
alter table cheque_status add column if not exists new_date date;     -- CRM ne present date badli

create or replace function cheque_register(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with u as (  -- Users: name → branch (retail entry kis branch se)
    select vals->>1 as uname, vals->>9 as branch from erp_rows where tab='Users'
  ), r as (
    select 'retail' as origin, vals->>0 as ref, vals->>3 as party, vals->>2 as party_code,
           coalesce(substring(vals->>6 from '#\s*([A-Za-z0-9\-/]+)'),'') as cheque_no,
           cheque_date_of(vals->>6, nullif(vals->>1,'')::date) as orig_date,
           (vals->>4)::numeric as amount, vals->>8 as received_by, nullif(vals->>1,'')::date as pay_date,
           coalesce(nullif(vals->>11,''),'') as cash_status,
           case when exists (select 1 from u where u.uname = vals->>8 and u.branch ~* 'civil') then 'BSCL'
                when exists (select 1 from u where u.uname = vals->>8 and u.branch ~* 'hambran') then 'BSHR'
                else 'Wholesale' end as def_tag
    from erp_rows where tab='Payments' and vals->>5='Cheque' and coalesce(vals->>4,'') <> ''
    union all
    select 'wholesale', p.pno, p.party_name, p.party_code,
           coalesce(substring(p.source_detail from '#\s*([A-Za-z0-9\-/]+)'),''),
           cheque_date_of(p.source_detail, p.pdate),
           p.amount, p.created_by, p.pdate, p.check_status,
           case when p.party_code='BSCL' then 'BSCL' when p.party_code='BSHR' then 'BSHR' else 'Wholesale' end
    from ws_payments p where p.source='Cheque' and p.direction='IN' and p.status='Active'
  )
  select coalesce(jsonb_agg(row_to_json(x) order by x.cheque_date, x.ref), '[]'::jsonb) from (
    select r.origin, r.ref, r.party, r.party_code, r.cheque_no, r.amount, r.received_by, r.pay_date, r.cash_status,
           coalesce(s.new_date, r.orig_date) as cheque_date, r.orig_date, s.new_date,
           coalesce(s.tag, r.def_tag) as tag,
           coalesce(s.status,'Pending') as status, coalesce(s.represent_count,0) as represent_count,
           coalesce(s.history,'[]'::jsonb) as history, s.updated_by, s.updated_at
    from r left join cheque_status s on s.origin=r.origin and s.ref=r.ref
    where (p_from is null or coalesce(s.new_date, r.orig_date) >= p_from) and (p_to is null or coalesce(s.new_date, r.orig_date) <= p_to)
  ) x
$$;

create or replace function cheque_set(p_origin text, p_ref text, p_action text, p_by text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cur text; nxt text; rc int; h jsonb;
begin
  select status, represent_count into cur, rc from cheque_status where origin=p_origin and ref=p_ref;
  cur := coalesce(cur,'Pending'); rc := coalesce(rc,0);
  -- v111: meta actions (status same rehta hai)
  if p_action = 'tag' then
    if p_note not in ('Wholesale','BSHR','BSCL') then raise exception 'Tag galat'; end if;
    h := jsonb_build_array(jsonb_build_object('a','tag','to',cur,'by',p_by,'at',now(),'note','tag → '||p_note));
    insert into cheque_status(origin, ref, status, represent_count, history, updated_by, updated_at, tag)
    values (p_origin, p_ref, cur, rc, h, coalesce(p_by,''), now(), p_note)
    on conflict (origin, ref) do update set tag=excluded.tag, history=cheque_status.history||excluded.history, updated_by=excluded.updated_by, updated_at=now();
    return jsonb_build_object('status', cur, 'tag', p_note);
  elsif p_action = 'redate' then
    if cur in ('Cleared','Cancelled') then raise exception 'Cleared/Cancelled cheque ki date nahi badal sakte'; end if;
    h := jsonb_build_array(jsonb_build_object('a','redate','to',cur,'by',p_by,'at',now(),'note','present date → '||p_note));
    insert into cheque_status(origin, ref, status, represent_count, history, updated_by, updated_at, new_date)
    values (p_origin, p_ref, cur, rc, h, coalesce(p_by,''), now(), substring(p_note from '^\d{4}-\d{2}-\d{2}')::date)
    on conflict (origin, ref) do update set new_date=excluded.new_date, history=cheque_status.history||excluded.history, updated_by=excluded.updated_by, updated_at=now();
    return jsonb_build_object('status', cur, 'new_date', p_note);
  end if;
  nxt := case p_action
           when 'send' then case when cur in ('Pending','Bounced') then 'Sent' else null end
           when 'clear' then case when cur='Sent' then 'Cleared' else null end
           when 'bounce' then case when cur='Sent' then 'Bounced' else null end
           when 'represent' then case when cur='Bounced' then 'Pending' else null end
           when 'cancel' then case when cur in ('Pending','Bounced','Sent') then 'Cancelled' else null end
           when 'uncancel' then case when cur='Cancelled' then 'Pending' else null end
           else null end;
  if nxt is null then raise exception 'Ye action (%) abhi allowed nahi — cheque status % hai', p_action, cur; end if;
  if p_action='cancel' and length(trim(coalesce(p_note,''))) < 3 then raise exception 'Cancel ka reason likhna zaroori hai'; end if;
  if p_action='represent' then rc := rc + 1; end if;
  insert into cheque_status(origin, ref, status, represent_count, history, updated_by, updated_at)
  values (p_origin, p_ref, nxt, rc, jsonb_build_array(jsonb_build_object('a',p_action,'to',nxt,'by',p_by,'at',now(),'note',coalesce(p_note,''))), coalesce(p_by,''), now())
  on conflict (origin, ref) do update set status=excluded.status, represent_count=excluded.represent_count,
    history = cheque_status.history || excluded.history, updated_by=excluded.updated_by, updated_at=now();
  return jsonb_build_object('status', nxt, 'represent_count', rc);
end $$;
