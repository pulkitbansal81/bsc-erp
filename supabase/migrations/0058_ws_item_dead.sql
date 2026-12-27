-- v116: dead stock tag (jaise kit)
alter table ws_items add column if not exists dead boolean not null default false;
create or replace function ws_dead_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    update ws_items set dead = coalesce((r->>'dead')::boolean, dead) where code = r->>'code';
    if found then n := n + 1; end if;
  end loop;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'dead-set', 'items', n || ' items');
  return jsonb_build_object('n', n);
end $$;
