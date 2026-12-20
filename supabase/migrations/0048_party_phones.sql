-- v93: party phones bulk set (Excel) — phone column mein multiple numbers comma se
create or replace function ws_parties_phones_set(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0; ph text;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if not exists (select 1 from ws_parties where code = r->>'code') then continue; end if;
    ph := regexp_replace(coalesce(r->>'phone',''), '[^0-9,+ ]', '', 'g');
    ph := regexp_replace(ph, '\s*,\s*', ', ', 'g'); ph := trim(both ', ' from ph);
    update ws_parties set phone = ph where code = r->>'code' and phone is distinct from ph;
    if found then n := n + 1; end if;
  end loop;
  insert into ws_audit(by_, kind, ref, note) values (coalesce(p_by,''), 'party-phones', 'excel', n || ' parties');
  return jsonb_build_object('n', n);
end $$;
