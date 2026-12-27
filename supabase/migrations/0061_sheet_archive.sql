-- v121: Google Sheets ka raw archive (delete se pehle) — har sheet/tab/row jaisi hai waisi
create table if not exists sheet_archive (
  id bigserial primary key,
  sheet_id text not null,
  sheet_name text not null,
  tab text not null,
  row_no int not null,
  vals jsonb not null,
  archived_at timestamptz not null default now(),
  unique (sheet_id, tab, row_no)
);
create index if not exists sheet_archive_tab on sheet_archive(sheet_id, tab);
alter table sheet_archive enable row level security;

create table if not exists sheet_archive_meta (
  sheet_id text not null, tab text not null, sheet_name text, sheet_rows int, sheet_cols int, header jsonb, done boolean default false, updated_at timestamptz default now(),
  primary key (sheet_id, tab)
);
alter table sheet_archive_meta enable row level security;

-- summary for Admin screen: sheet → tab → counts (sheet vs archived)
create or replace function sheet_archive_summary()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x.sheet_name, x.tab), '[]'::jsonb) from (
    select m.sheet_id, m.sheet_name, m.tab, m.sheet_rows, m.sheet_cols, m.header, m.done, m.updated_at,
           (select count(*) from sheet_archive a where a.sheet_id = m.sheet_id and a.tab = m.tab) as archived_rows
    from sheet_archive_meta m) x;
$$;
create or replace function sheet_archive_rows(p_sheet text, p_tab text, p_q text, p_limit int, p_offset int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'total', (select count(*) from sheet_archive a where a.sheet_id=p_sheet and a.tab=p_tab and (coalesce(p_q,'')='' or a.vals::text ilike '%'||p_q||'%')),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('n', a.row_no, 'v', a.vals) order by a.row_no), '[]'::jsonb) from (
       select * from sheet_archive a where a.sheet_id=p_sheet and a.tab=p_tab and (coalesce(p_q,'')='' or a.vals::text ilike '%'||p_q||'%') order by a.row_no limit greatest(coalesce(p_limit,500),1) offset greatest(coalesce(p_offset,0),0)) a));
$$;
