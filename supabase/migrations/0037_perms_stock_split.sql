-- v78.1: jin Purchase Manager users ke rights custom saved hain unme stock.split jod do (role default baad mein aaya)
update ws_user_perms p
set rights = p.rights || '["stock.split"]'::jsonb, updated_by = 'migration v78.1', updated_at = now()
from erp_rows u
where u.tab = 'Users'
  and lower(trim(u.vals->>2)) = lower(trim(p.username))
  and (u.vals->>4) ilike '%purchase%'
  and not (p.rights ? 'stock.split') and not (p.rights ? 'stock');
