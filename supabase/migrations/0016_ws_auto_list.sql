-- v50.2: Cartage → kis auto ko (list), heads se "Auto" hata
insert into ws_list_items(kind, name) values ('AUTO','SACHIN'),('AUTO','ANIL'),('AUTO','INDERMOHAN') on conflict do nothing;
create or replace function ws_lists()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'vehicles', (select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from ws_list_items where kind='VEHICLE' and status='Active'),
    'salary',   (select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from ws_list_items where kind='SALARY' and status='Active'),
    'autos',    (select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from ws_list_items where kind='AUTO' and status='Active'));
$$;
create or replace function ws_list_add(p_kind text, p_name text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text := upper(trim(coalesce(p_name,'')));
begin
  if p_kind not in ('VEHICLE','SALARY','AUTO') then raise exception 'kind galat'; end if;
  if nm = '' then raise exception 'Naam likho'; end if;
  insert into ws_list_items(kind, name, created_by) values (p_kind, nm, coalesce(p_by,''))
  on conflict (kind, name) do update set status = 'Active';
  return jsonb_build_object('name', nm);
end $$;
