-- v122: B2B (Visits/Sampling/DealerReturns/DealerList/beats/SampleSheet) native in erp_rows (tabs B2B_*) — purani Google Sheet se bridge khatam
create or replace function erp_b2b_visits_bulk(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare maxn bigint := 0; r jsonb; v jsonb; nid text; ids jsonb := '[]'::jsonb; nrid bigint; w int := 14;
begin
  perform pg_advisory_xact_lock(hashtext('erp_tab_B2B_Visits'));
  select coalesce(max(nullif(substring(vals->>0 from '^V0*([0-9]+)$'), '')::bigint), 0) into maxn from erp_rows where tab = 'B2B_Visits' and vals->>0 ~ '^V[0-9]+$';
  select coalesce(max(rid), 1) into nrid from erp_rows where tab = 'B2B_Visits';
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    v := r; while jsonb_array_length(v) < w loop v := v || '[""]'::jsonb; end loop;
    maxn := maxn + 1; nid := 'V' || lpad(maxn::text, 4, '0'); v := jsonb_set(v, '{0}', to_jsonb(nid));
    nrid := nrid + 1; insert into erp_rows(tab, rid, vals) values ('B2B_Visits', nrid, v); ids := ids || to_jsonb(nid);
  end loop;
  return jsonb_build_object('ids', ids);
end $$;
