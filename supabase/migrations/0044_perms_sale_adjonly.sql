-- v86: Purchase Manager (custom saved rights) → sale tab + sale.adjonly
update ws_user_perms p set tabs = case when p.tabs ? 'sale' then p.tabs else p.tabs || '["sale"]'::jsonb end,
  rights = case when p.rights ? 'sale.adjonly' then p.rights else p.rights || '["sale.adjonly"]'::jsonb end,
  updated_by = 'migration v86', updated_at = now()
from erp_rows u where u.tab = 'Users' and lower(trim(u.vals->>2)) = lower(trim(p.username)) and (u.vals->>4) ilike '%purchase%';
