-- v50: wholesale expense — vehicles list, salary people list (add-able), monthly summary
create table if not exists ws_list_items (
  kind text not null,           -- VEHICLE | SALARY
  name text not null,
  status text not null default 'Active',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  primary key (kind, name)
);
insert into ws_list_items(kind, name) values
 ('VEHICLE','PB10 GY 7964'),('VEHICLE','PB10 GY 7296'),('VEHICLE','PB10 HQ 5837'),('VEHICLE','PB10 GD 8448'),('VEHICLE','PB10 JL 5218'),('VEHICLE','PB10 KK 0564'),
 ('SALARY','GUDU'),('SALARY','RAJ KUMAR'),('SALARY','BALJINDER'),('SALARY','PRABHJOT')
on conflict do nothing;

create or replace function ws_lists()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'vehicles', (select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from ws_list_items where kind='VEHICLE' and status='Active'),
    'salary',   (select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from ws_list_items where kind='SALARY' and status='Active'));
$$;

create or replace function ws_list_add(p_kind text, p_name text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text := upper(trim(coalesce(p_name,'')));
begin
  if p_kind not in ('VEHICLE','SALARY') then raise exception 'kind galat'; end if;
  if nm = '' then raise exception 'Naam likho'; end if;
  insert into ws_list_items(kind, name, created_by) values (p_kind, nm, coalesce(p_by,''))
  on conflict (kind, name) do update set status = 'Active';
  return jsonb_build_object('name', nm);
end $$;

-- category-wise month summary (Salary: kisko kitni; Vehicle Repair: kis gadi par kitna)
create or replace function ws_exp_summary(p_from date, p_to date, p_cat text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'by_detail', (select coalesce(jsonb_agg(jsonb_build_object('detail', d, 'total', t, 'n', n) order by t desc),'[]'::jsonb)
                  from (select detail d, sum(amount) t, count(*) n from ws_expenses where status='Active' and category = p_cat and edate between p_from and p_to group by detail) x),
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('eno', eno, 'edate', edate, 'detail', detail, 'notes', notes, 'amount', amount, 'source', source, 'by', created_by) order by edate desc, eno desc),'[]'::jsonb)
                from ws_expenses where status='Active' and category = p_cat and edate between p_from and p_to),
    'total', (select coalesce(sum(amount),0) from ws_expenses where status='Active' and category = p_cat and edate between p_from and p_to));
$$;
