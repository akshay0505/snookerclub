# Runbook

How to run, deploy, roll back, rotate secrets and restore the database.
Hosts are not chosen yet (Phase 0 milestone 0.5). Steps marked **[host]** need filling in once they are.

## 1. Environments

| Environment | Branch | Web | API | Database |
|---|---|---|---|---|
| Local | any | http://localhost:3000 | http://localhost:4000 | Docker `snooker` on port 5433 |
| Staging | `develop` | https://staging-app.<domain> | https://staging-api.<domain> | Staging Postgres |
| Production | `main` | https://app.<domain> | https://api.<domain> | Production Postgres |

### API environment variables (set as secrets on the container host)

| Name | Example / rule |
|---|---|
| `NODE_ENV` | `production` (also on staging) |
| `DB_URL` | `postgresql://user:pass@host:5432/db?sslmode=require` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two different random values, 32+ characters. `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `WEB_ORIGINS` | Exact web origin, e.g. `https://app.<domain>`. No wildcards |
| `COOKIE_SECURE` | `true` (the API refuses to start in production otherwise) |
| `COOKIE_SAMESITE` | `lax` when web and API share a site (recommended). `none` when the browser calls the API on a different site, such as the Cloud Run `*.run.app` URL; then test login on an iPhone, since Safari may block cross-site cookies |
| `TRUST_PROXY` | `1` behind the host's load balancer |
| `ACCESS_TOKEN_TTL_MIN`, `REFRESH_TOKEN_TTL_DAYS` | Defaults 15 and 7 |
| `LOG_LEVEL` | `info` |

The API validates all of these at startup and exits with a list of problems if any are missing or weak.

### GitHub environment settings (for `.github/workflows/deploy.yml`)

- Secrets: `DB_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, plus the container host's deploy token **[host]**
- Variables: `API_BASE_URL` (e.g. `https://staging-api.<domain>`), `CF_PAGES_PROJECT`
- Repository variable `DEPLOY_ENABLED=true` once everything above exists

## 2. Local development

```bash
pnpm install
pnpm db:up                                  # Postgres in Docker (port 5433)
cp clubmgmtapis/.env.example clubmgmtapis/.env.local   # then fill in the two secrets
pnpm --filter clubmgmtapis db:migrate
pnpm --filter clubmgmtapis create-admin --username owner --name "Club Owner"
pnpm --filter clubmgmtapis seed             # table types, rates, tables, products (placeholder values!)
pnpm dev:api                                # http://localhost:4000
pnpm dev:web                                # http://localhost:3000
```

`clubmgmtapis/.env.local` overrides `clubmgmtapis/.env`.

Tests: `pnpm --filter clubmgmtapis test` (uses database `snooker_test`, wiped every run) and
`pnpm --filter clubmgmtui test:e2e` (uses `snooker_e2e`, wiped every run; ports 3100 and 4100).

## 3. Deploy

Automatic: merge to `develop` (staging) or `main` (production). The workflow runs, in this order:

1. Build the API image and push it to GHCR, tagged with the commit SHA
2. **Migrate**: `node dist/scripts/migrate.js` against the environment's database. A failure stops the deploy
3. **Deploy API** **[host]**, then wait for `/readyz`
4. **Build web** with that environment's `NEXT_PUBLIC_API_BASE_URL` and upload `clubmgmtui/out` to Cloudflare Pages

Before a **production** deploy that contains a migration, take a backup (section 6) first.

Manual deploy (same order):

```bash
docker build -f clubmgmtapis/Dockerfile -t snooker-api .
docker run --rm --env-file prod.env snooker-api node dist/scripts/migrate.js
# deploy the image to the host [host]
NEXT_PUBLIC_API_BASE_URL=https://api.<domain> pnpm --filter clubmgmtui build
pnpm dlx wrangler@4 pages deploy clubmgmtui/out --project-name <project> --branch main
```

### Seed masters on a new environment

`node dist/scripts/seed.js` adds table types, rates, the four tables and the product list. It skips anything that
already exists by name, so it is safe to rerun. **Edit the values in `clubmgmtapis/scripts/seed.ts` to the club's real
rates, rounding and prices first** — the checked-in values are placeholders.

### Releasing inventory (v0.3) on a live club

Migration `0003` adds the stock tables; until stock is counted every product shows as out of stock.
On release day: do a physical count, then Inventory → **Stock count** and type every product's count.
Note the time. Sales made before this have no stock movements and are never back-filled.

### Releasing credit (v0.4): opening balances

Migration `0004` adds the credit ledger. Before the pilot, export the "who owes what" sheet from
Excel as CSV with columns `name, phone, amount` (phone optional, amount in rupees). Then
Customers → **Import balances** → *Check (dry run)*, fix any problem rows in the file, and import.
Compare the total shown with the Excel total, and keep the CSV as evidence for any later dispute.
Each customer can receive only one opening balance; corrections after that are admin adjustments.

### Releasing discounts and membership (v0.5, v0.6)

Migrations `0005`–`0007` add discount rules, membership plans and membership minutes. Run
`pnpm db:migrate` (it prints the target database first: check it before continuing).
Then More → **Plans** and add the club's plans (price, minutes, table type, validity).
A membership is prepaid playing minutes only; it never pays for products. Staff apply it per
table at Close & pay with the **Use membership** switch (off by default). Existing members'
minutes from Excel go in through Customers → (customer) → **Adjust** with the reason
"Opening minutes".

Minutes past their expiry are never used by a bill. The API also marks them expired every
hour while running; admins can force it from Plans → **Run expiry now**. On Cloud Run
with scale-to-zero the hourly job only runs while an instance is up, which is fine: expiry is
checked again at the moment of every bill.

### Releasing the owner dashboard and day-end closing (v0.7)

Migration `0008` adds credit follow-ups, cash entries and day closings, new settings columns
and four indexes. It changes no existing data. After `pnpm db:migrate`:

1. Settings → **Dashboard**: set the opening hours (until then table use is measured against
   24 hours a day), the days after which credit is overdue (default 15) and, if wanted, a credit target.
2. Opening balances imported before v0.7 have no start date, so the Credit Recovery Centre marks
   them "date unknown" and ages them from the import day. New imports accept an optional
   `since` column (`2026-03-10` or `10/03/2026`): `name, phone, amount, since`.
3. Day closing: each morning (or at closing time) put the opening float in through
   Dashboard → **Day closing** → Cash in and out, add any cash paid out with a reason, then
   count the till and close the day. A bill reopened on a closed day shows a warning; reopen
   the day with a reason and close it again.

Dashboard, reports, day closing and cash entries are admin only (the API refuses workers).
Insight thresholds have defaults (see `INSIGHT_DEFAULTS` in `settings.repo.ts`) and can be
changed through `PATCH /settings` `insightSettings`.

### Bills rounded up to whole rupees (engine 1.4.0)

Migration `0009` allows a "Round off" bill line. From this release every new bill total is
rounded **up** to the next whole rupee, shown as its own line (1 to 99 paise). Bills closed
before keep their exact paise.

### Stop for now, pay later

Migration `0010` adds the session status `held`. "Stop for now" on a session ends its clock and
frees the table; the game waits under "Stopped, pay later" on the board. "Play again" (or the
Start dialog of any free table) carries it on with that table's rate; the gap is never billed and
everything is paid on one bill. Stopped games appear on the dashboard's running list as
"stopped, pays later" but do not count as busy tables. Check that list is empty before closing
the day.

### First admin on a new environment

Run once, inside the API container or anywhere with the database URL:

```bash
node dist/scripts/create-admin.js --username owner --name "Club Owner"   # asks for the password
```

## 4. Roll back

- **API**: redeploy the previous image tag (previous commit SHA) **[host]**. Migrations are additive (docs/00 section 9), so the previous API works with the newer schema.
- **Web**: in Cloudflare Pages → Deployments, pick the previous production deployment → "Rollback".
- **Database**: never roll back with down-migrations. Fix forward with a new migration. Restore from backup (section 6) only for data loss.

## 5. Rotate secrets

- **JWT secrets**: set new `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` on the host and restart. Everyone is logged out and must log in again. Do it outside opening hours.
- **Database password**: create the new password at the provider, update `DB_URL` on the host and in the GitHub environment secret, restart the API, then revoke the old password.
- **Cloudflare token**: create a new token (Pages edit only), update the GitHub secret, delete the old token.
- **A worker's password**: Users page → Reset password. That logs them out on every device.

## 6. Backups and restore

Provider automated backups and point-in-time restore must be on for production **[host]**.

Manual backup before a production migration:

```bash
pg_dump --format=custom --no-owner "$PROD_DB_URL" > backup-$(date +%Y%m%d-%H%M).dump
```

Restore into a scratch database (the test-restore drill):

```bash
createdb -h <host> -U <user> snooker_restore_test
pg_restore --no-owner --dbname "postgresql://<user>:<pass>@<host>/snooker_restore_test" backup-XXXX.dump
psql "postgresql://.../snooker_restore_test" -c "select count(*) from users; select count(*) from audit_logs;"
```

Compare the counts with production, then drop the scratch database.

### Restore drill log

| Date | Who | Backup used | Result | Time taken |
|---|---|---|---|---|
| | | | | |

## 7. Monitoring

- Uptime monitor on `https://api.<domain>/healthz` with phone alerts **[to set up]**
- `/readyz` returns 503 when the database is unreachable
- Logs are JSON (pino). Every line has a request id, also returned in the `X-Request-Id` header, so an error a worker reports can be found by that id
- Sentry for API and web **[to set up]**
