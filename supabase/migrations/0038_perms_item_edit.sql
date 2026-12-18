-- v79: Purchase Manager users (custom saved rights) ko item.edit bhi
update ws_user_perms p
set rights = p.rights || '["item.edit"]'::jsonb, updated_by = 'migration v79', updated_at = now()
from erp_rows u
where u.tab = 'Users' and lower(trim(u.vals->>2)) = lower(trim(p.username))
  and (u.vals->>4) ilike '%purchase%'
  and not (p.rights ? 'item.edit') and not (p.rights ? 'item');
