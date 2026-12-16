# DB backup & restore

**Kya:** har raat 2:00 IST `.github/workflows/backup.yml` poore Supabase DB ka dump leta hai (roles + schema + data) aur GitHub Actions artifact mein 90 din rakhta hai. Encrypted agar `BACKUP_PASSPHRASE` secret set hai.

**Kahan dekhein:** GitHub → bsc-erp → Actions → "Nightly DB backup" → koi run → neeche *Artifacts* → `bsc-erp-db-<date>` download.

**Manual backup abhi:** Actions → Nightly DB backup → *Run workflow*. (Koi bhi risky SQL chalane se pehle ye karo.)

## Restore (sirf zaroorat par — pehle Claude se discuss)
```bash
unzip bsc-erp-db-2026-12-18_0200.zip
gpg -d bsc-erp-2026-12-18_0200.tar.gz.gpg > b.tar.gz     # passphrase poochhega
mkdir b && tar -xzf b.tar.gz -C b                           # roles.sql schema.sql data.sql
# naya/khali project ya local DB par:
psql "$DB_URL" -f b/roles.sql
psql "$DB_URL" -f b/schema.sql
psql "$DB_URL" -f b/data.sql
```
Sirf kuch rows wapas chahiye (jaise galti se cancel kiya voucher) → `data.sql` mein us table ka COPY block dhoondh kar sirf wo rows insert karo — poora restore mat karo.

**Secrets (repo → Settings → Secrets → Actions):** SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD (deploy ke liye pehle se), `BACKUP_PASSPHRASE` (koi lambi line — password manager mein bhi save karo; ye kho gaya to backup nahi khulega).
