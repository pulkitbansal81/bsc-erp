-- v83: Purchase Manager (custom saved rights) ko item.merge
update ws_user_perms p set rights = p.rights || '["item.merge"]'::jsonb, updated_by = 'migration v83', updated_at = now()
from erp_rows u where u.tab = 'Users' and lower(trim(u.vals->>2)) = lower(trim(p.username))
  and (u.vals->>4) ilike '%purchase%' and not (p.rights ? 'item.merge') and not (p.rights ? 'item');
