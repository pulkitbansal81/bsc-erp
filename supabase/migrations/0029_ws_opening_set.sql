-- v61: Admin — party opening balance change (audit log)
create table if not exists ws_audit (id bigserial primary key, at timestamptz not null default now(), by_ text not null default '', kind text not null, ref text not null default '', note text not null default '');
create or replace function ws_party_opening_set(p_code text, p_amount numeric, p_by text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_ numeric; nm text;
begin
  select opening_balance, name into old_, nm from ws_parties where code = p_code;
  if nm is null then raise exception 'Party nahi mili'; end if;
  update ws_parties set opening_balance = coalesce(p_amount,0) where code = p_code;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'opening_balance', p_code, nm || ': ' || coalesce(old_,0) || ' → ' || coalesce(p_amount,0) || case when coalesce(p_note,'') <> '' then ' · ' || p_note else '' end);
  return jsonb_build_object('code', p_code, 'old', old_, 'new', p_amount);
end $$;
