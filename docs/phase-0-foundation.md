# Phase 0: Foundation

**Release:** v0.1
**Estimate:** 4 to 6 working days
**Depends on:** a domain name you control, a Cloudflare account, a GitHub account

## 1. Goal

Have an empty but real system running on the internet: staff can log in from a phone, admins can create worker accounts, and every later phase can be deployed with one push. No snooker features yet.

## 2. Scope

**In**
- Monorepo, tooling and CI
- API skeleton with config, logging, error handling, health checks, database and migrations
- Authentication with JWT in cookies, roles, rate limiting
- User management (admin only), audit log, club settings
- Frontend shell: login, role-aware navigation, API client, mobile layout
- Infrastructure for staging and production: Postgres, API container, Cloudflare Pages, domains, secrets, backups, monitoring

**Out**
- Any table, product, session or billing feature (Phase 1)

## 3. Decisions to make at the start

| Decision | Requirements | Options to compare |
|---|---|---|
| Postgres provider | Region near India, automated daily backups, point-in-time restore, TLS, small connection limits are fine, separate databases for staging and production | Neon, Supabase (used as plain Postgres), Railway, DigitalOcean Managed, AWS RDS |
| Container host | Runs one Docker image, HTTPS with custom domain, health checks, auto-restart, secret storage, logs, region near India, simple deploy from CI | Fly.io, Railway, Render, a small VPS with Docker and Caddy |
| Domain | You control DNS. Two subdomains per environment | `app.` and `api.` plus `staging-app.` and `staging-api.` |

Write the choices and their monthly cost in the README of the repo. Verify current pricing and regions on the providers' sites before deciding. Put the API and database in the same region.

## 4. Database changes (migration 0001)

| Table | Columns |
|---|---|
| `users` | `id` uuid pk, `name`, `username` (unique, case-insensitive), `password_hash`, `role` ('admin' or 'worker'), `is_active` bool, `must_change_password` bool, `last_login_at`, `created_at`, `updated_at` |
| `refresh_tokens` | `jti` uuid pk, `user_id` fk, `family_id` uuid, `issued_at`, `expires_at`, `used_at`, `revoked_at`, `replaced_by` jti, `user_agent`, `ip` |
| `club_settings` | single row: `club_name`, `timezone` default 'Asia/Kolkata', `business_day_cutoff_hour` default 6, `bill_prefix` default 'SC' |
| `audit_logs` | `id` bigserial, `at`, `user_id`, `entity_type`, `entity_id`, `action`, `before` jsonb, `after` jsonb, `reason`, `request_id` |

Constraints: role check, unique username on lower-case, index on `refresh_tokens(user_id)`, `audit_logs(entity_type, entity_id)` and `audit_logs(at)`.

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/healthz` | public | Process is alive |
| GET | `/readyz` | public | Database reachable |
| POST | `/api/v1/auth/login` | public | Rate limited. Sets both cookies. Returns user profile (no tokens in body) |
| POST | `/api/v1/auth/refresh` | cookie | Rotates refresh token, sets new cookies |
| POST | `/api/v1/auth/logout` | any | Revokes token family, clears cookies |
| GET | `/api/v1/auth/me` | any | Current user and role |
| POST | `/api/v1/auth/change-password` | any | Requires current password. Clears `must_change_password` |
| GET | `/api/v1/users` | admin | List |
| POST | `/api/v1/users` | admin | Create worker or admin, sets temporary password |
| PATCH | `/api/v1/users/:id` | admin | Name, role, active. Cannot deactivate the last active admin |
| POST | `/api/v1/users/:id/reset-password` | admin | Sets a temporary password, forces change |
| GET | `/api/v1/audit-logs` | admin | Filter by date, user, entity. Paginated |
| GET | `/api/v1/settings` | any | Club name, timezone, cut-off hour |
| PATCH | `/api/v1/settings` | admin | Update settings |

First admin: created by a command-line script run once on the server (`create-admin`), never by an open endpoint.

## 6. Frontend

- Login page (username, password, clear error text)
- "Change password" page, shown forcibly when `must_change_password` is true
- App shell: top bar with club name and user menu, bottom navigation on phones, side navigation on larger screens. Items are filtered by role (only a placeholder "Home" for now)
- Admin pages: Users (list, add, edit, deactivate, reset password), Audit log (table with filters), Settings
- 403 and 404 pages
- API client: sends cookies, adds `X-Requested-With`, single-flight silent refresh on 401, redirects to login if refresh fails
- Design tokens, spacing, font sizes and the base components (button, input, select, dialog, toast, table, empty state)
- PWA basics: web app manifest, icons, installable on a phone home screen (offline caching is not needed)

## 7. Task checklist

### Milestone 0.1: Repo and tooling
- [ ] Create the GitHub repository (private) and the pnpm workspace layout from the architecture file
- [ ] TypeScript strict config shared across packages
- [ ] ESLint, Prettier, editor config
- [ ] `docker-compose.yml` for local Postgres
- [ ] `.env.example` for each app, and a rule that real `.env` files are never committed
- [ ] Branch strategy: `main` (production), `develop` (staging), feature branches

### Milestone 0.2: API skeleton
- [ ] Fastify app with plugin structure (config, logger, db, auth, routes)
- [ ] Environment validation that fails fast on missing or weak secrets
- [ ] Request ID, structured logs, central error handler that returns the standard error body
- [ ] Drizzle setup, migration tooling, migration 0001
- [ ] Health endpoints
- [ ] Security plugins: Helmet, CORS (exact origin), rate limit, cookie
- [ ] Origin and `X-Requested-With` check for state-changing requests
- [ ] Route table test: every route must declare a role rule

### Milestone 0.3: Authentication
- [ ] Password hashing with argon2id
- [ ] Access and refresh token creation and verification (separate secrets)
- [ ] Login, refresh (rotation and reuse detection), logout, me, change password
- [ ] Per-request user lookup and active check
- [ ] Login rate limit and lockout behaviour
- [ ] `create-admin` script
- [ ] Audit helper that writes inside the caller's transaction
- [ ] User management endpoints and settings endpoints

### Milestone 0.4: Frontend shell
- [ ] Next.js app with `output: "export"`, `trailingSlash`, unoptimized images
- [ ] Tailwind and shadcn/ui set up, base components
- [ ] API client with silent refresh
- [ ] Login, change password, app shell, role-based navigation, 403 and 404
- [ ] Users, Audit log and Settings pages
- [ ] `_headers` file with CSP and security headers
- [ ] Manifest and icons

### Milestone 0.5: Infrastructure and delivery
- [ ] Create staging and production Postgres databases, store connection strings as secrets
- [ ] Write the Dockerfile (multi-stage, non-root user, healthcheck, small image)
- [ ] Deploy the API container to staging and production hosts with custom domains and TLS
- [ ] Create two Cloudflare Pages projects (or one with two environments), connect `develop` and `main`, set `NEXT_PUBLIC_API_BASE_URL`, add custom domains
- [ ] DNS records for all four subdomains
- [ ] GitHub Actions: on pull request run lint, typecheck, test, build. On push to `develop` or `main`: build image, run migrations as a release step, deploy API, trigger web build
- [ ] Sentry for API and web, uptime monitor on `/healthz` with an alert to your phone
- [ ] Confirm database backups are on. Do a **test restore** into a scratch database and record the steps
- [ ] Write `docs/runbook.md`: how to deploy, roll back, rotate secrets, restore a backup

## 8. Tests required

- Unit: password hashing, token creation and expiry, refresh rotation, reuse detection
- API integration (real Postgres):
  - Login success and failure, rate limit kicks in
  - Expired access token returns 401, refresh restores access
  - Reused refresh token revokes the family
  - Deactivated user is rejected on the very next request
  - Worker gets 403 on every admin route
  - Requests with a wrong `Origin` or missing `X-Requested-With` are rejected
  - Cannot deactivate the last active admin
- Route table test (every route has a role rule)
- End to end (Playwright): admin logs in, creates a worker, worker logs in and sees no admin menu, typing an admin URL shows 403, logout works

## 9. Acceptance criteria

- [ ] On your phone, `https://staging-app.<domain>` loads, you can log in and the session survives a page refresh
- [ ] Cookies are HttpOnly and Secure in browser dev tools, and no token is visible to JavaScript or in the response body
- [ ] Worker cannot open Users, Audit log or Settings edit, even by typing the address
- [ ] Deactivating a logged-in worker blocks them on their next action
- [ ] A change to `develop` automatically reaches staging, and a change to `main` reaches production
- [ ] A database backup was restored successfully at least once
- [ ] The audit log shows user creation and settings changes with who and when
- [ ] The app can be added to the phone home screen

## 10. Release steps

Follow the generic checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.1.0`.

## 11. Risks and notes

| Risk | Note |
|---|---|
| Cookies fail to be sent | Almost always a domain mismatch or missing `credentials: "include"`. Test on a real phone over mobile data early |
| Safari strictness | Test login on an iPhone if any staff use one |
| Free-tier databases pausing or lacking backups | Use a plan with backups for production. Free plans only for staging |
| Secrets leaking | Never put secrets in the web app. Only the API base URL is public |
