-- v57: wholesale per-user rights (tabs + master rights). Row na ho to role defaults (API mein).
create table if not exists ws_user_perms (
  username text primary key,
  tabs jsonb not null default '[]'::jsonb,     -- ["dash","sale",...]
  rights jsonb not null default '[]'::jsonb,   -- ["cat","wh","item","party"]
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
create or replace function ws_perms_set(p_user text, p_tabs jsonb, p_rights jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  insert into ws_user_perms(username, tabs, rights, updated_by, updated_at) values (lower(trim(p_user)), coalesce(p_tabs,'[]'::jsonb), coalesce(p_rights,'[]'::jsonb), coalesce(p_by,''), now())
  on conflict (username) do update set tabs = excluded.tabs, rights = excluded.rights, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('username', lower(trim(p_user)));
end $$;
create or replace function ws_perms_all()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(username, jsonb_build_object('tabs', tabs, 'rights', rights, 'updated_by', updated_by, 'updated_at', updated_at)), '{}'::jsonb) from ws_user_perms;
$$;
