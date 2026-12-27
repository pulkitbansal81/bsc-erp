-- v120: voucher cancel approval (non-admin → request with reason → Admin approve = ws_cancel_voucher)
create table if not exists ws_cancel_requests (
  id bigserial primary key,
  vno text not null,
  vtype text,
  party_name text,
  amount numeric,
  reason text not null,
  requested_by text not null,
  requested_at timestamptz not null default now(),
  status text not null default 'Pending',   -- Pending | Approved | Rejected
  decided_by text, decided_at timestamptz, decision_note text
);
alter table ws_cancel_requests enable row level security;
create index if not exists ws_cancel_requests_vno on ws_cancel_requests(vno);

create or replace function ws_cancel_request(p_vno text, p_reason text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v record;
begin
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Cancel ka reason likhna zaroori hai'; end if;
  select vno, vtype, status, party_name, grand_total into v from ws_vouchers where vno = p_vno;
  if v.vno is null then raise exception 'Voucher nahi mila'; end if;
  if v.status not in ('Active','Open') then raise exception 'Voucher pehle hi % hai', v.status; end if;
  if exists (select 1 from ws_cancel_requests where vno = p_vno and status = 'Pending') then raise exception 'Is voucher ki cancel request pehle se pending hai'; end if;
  insert into ws_cancel_requests(vno, vtype, party_name, amount, reason, requested_by) values (p_vno, v.vtype, v.party_name, v.grand_total, trim(p_reason), coalesce(p_by,''));
  return jsonb_build_object('ok', true, 'vno', p_vno);
end $$;

create or replace function ws_cancel_decide(p_id bigint, p_approve boolean, p_by text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from ws_cancel_requests where id = p_id and status = 'Pending';
  if r.id is null then raise exception 'Request nahi mili ya pehle decide ho chuki'; end if;
  if p_approve then
    perform ws_cancel_voucher(r.vno, coalesce(p_by,''));
    update ws_cancel_requests set status='Approved', decided_by=coalesce(p_by,''), decided_at=now(), decision_note=p_note where id=p_id;
  else
    update ws_cancel_requests set status='Rejected', decided_by=coalesce(p_by,''), decided_at=now(), decision_note=p_note where id=p_id;
  end if;
  return jsonb_build_object('ok', true, 'status', case when p_approve then 'Approved' else 'Rejected' end);
end $$;

create or replace function ws_cancel_requests_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by (x.status='Pending') desc, x.requested_at desc), '[]'::jsonb)
  from (select * from ws_cancel_requests where status='Pending' or requested_at > now() - interval '60 days') x;
$$;
