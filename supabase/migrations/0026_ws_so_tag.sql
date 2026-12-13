-- v56: Sales Order tag — Pending (default) | Hold | On order
alter table ws_vouchers add column if not exists so_tag text not null default 'Pending';
create or replace function ws_set_so_tag(p_vno text, p_tag text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_tag not in ('Pending','Hold','On order') then raise exception 'Tag galat'; end if;
  update ws_vouchers set so_tag = p_tag where vno = p_vno and vtype = 'HOLD' and status = 'Open';
  if not found then raise exception 'Open sales order nahi mila'; end if;
  return jsonb_build_object('vno', p_vno, 'so_tag', p_tag);
end $$;
