# 00. Architecture and Conventions

Read this first. Every phase file refers back to it.

## 1. Stack

| Area | Choice | Notes |
|---|---|---|
| Frontend | Next.js with `output: "export"` (static site), TypeScript, Tailwind CSS, shadcn/ui, TanStack Query | Fully static. All data comes from the API in the browser |
| Frontend hosting | Cloudflare Pages (static assets, also works as Workers static assets) | Build output folder: `apps/web/out` |
| Backend | Node.js (current LTS) with TypeScript, Fastify, Zod, Drizzle ORM, `pg`, pino logging | Runs as one container |
| Auth | JWT in HttpOnly cookies (access and refresh), argon2id password hashes | Details in section 4 |
| Database | PostgreSQL on a managed cloud provider | Region near India, automated backups, point-in-time restore |
| Backend hosting | Docker container behind HTTPS on a container host | Chosen in Phase 0 |
| Testing | Vitest (unit and API integration, against a real Postgres in Docker), Playwright (end to end) | The billing engine tests matter most |
| CI/CD | GitHub Actions | Lint, typecheck, test, build image, deploy |
| Monitoring | Sentry (errors), uptime monitor on `/healthz`, structured logs | |

## 2. Repository layout

```
snooker-club/
  web/                 Next.js static export
  clubmgmtapis/        Nodejs exporess API (Dockerfile lives here)
  docs/                These planning files
```

Rules:
- No business logic in React components. They show what the API returns.

## 3. Domains, hosting and the cookie problem

Authentication uses cookies, and the frontend and API are separate deployments. Browsers block or restrict cookies that are sent between unrelated sites. The fix is to keep both on the same registrable domain.

| Environment | Web | API |
|---|---|---|
| Production | `https://app.<yourdomain>` | `https://api.<yourdomain>` |
| Staging | `https://staging-app.<yourdomain>` | `https://staging-api.<yourdomain>` |
| Local | `http://localhost:3000` | `http://localhost:4000` |

Consequences you must follow:

- **Do not use the default `*.pages.dev` address for real use.** A `pages.dev` frontend calling your API on another domain is cross-site, and its cookies will be blocked in Safari and increasingly in Chrome. Add the custom domain to the Cloudflare Pages project.
- **Cloudflare preview deployments** (random `*.pages.dev` URLs for each branch) cannot log in against the API. Use the staging subdomain as the testing site instead, and deploy the `develop` branch to it.
- `NEXT_PUBLIC_API_BASE_URL` is fixed at build time, so staging and production are separate builds.
- Local development works because `localhost` ports share a site.

## 4. Authentication and authorization

### Tokens

| Token | Type | Lifetime | Cookie |
|---|---|---|---|
| Access | Signed JWT (claims: `sub` user id, `role`, `iat`, `exp`) | 15 minutes | `sc_at`, HttpOnly, Secure, SameSite=Lax, Path=/ |
| Refresh | Signed JWT with a unique `jti`, signed with a different secret | 7 days (configurable) | `sc_rt`, HttpOnly, Secure, SameSite=Lax, Path=/api/v1/auth |

- Cookies are host-only on the API host. JavaScript can never read them.
- Tokens are never placed in the response body, local storage or URLs.
- In local development `Secure` is switched off by a config flag only.

### Refresh and revocation

- Each refresh token's `jti` is stored in the `refresh_tokens` table with a `family_id`.
- On every refresh the old token is marked used and a new one issued (rotation).
- If a token that was already used is presented again, the whole family is revoked and the user must log in again (theft detection).
- Logout revokes the current family and clears both cookies.

### Per-request check

On every request the API verifies the access token, then loads the user by id and confirms `is_active`. The role used for authorization comes from the database, not from the token. This means deactivating a worker or changing a role takes effect immediately, not after the token expires.

### Authorization

- One `requireRole("admin")` or `requireRole("admin","worker")` hook is attached to every route. A route without an explicit rule fails the test suite (a test lists all routes and checks each has a rule).
- The frontend hides pages by role for convenience only. The API is the real lock.

### CSRF and CORS

- CORS allows only the exact web origin per environment, with credentials enabled. No wildcards.
- For POST, PUT, PATCH and DELETE the API requires the `Origin` header to match the allowed list, and a custom header `X-Requested-With: snooker-web`. Browsers cannot add this header cross-site without a CORS preflight, which the API refuses.
- SameSite=Lax cookies are the third layer.

### Passwords and login protection

- argon2id hashing. Minimum 8 characters, checked against a short list of common passwords.
- Rate limit login: 5 failed attempts per username and IP in 15 minutes, then wait. Generic error text ("wrong username or password").
- Admin can reset a worker's password. The worker must change it at next login.

## 5. API conventions

- Base path `/api/v1`. JSON only.
- Money: integer paise in fields named `...Paise`. The UI formats as ₹. Never floats.
- Durations: integer minutes. Timestamps: ISO-8601 UTC strings. Business date: `YYYY-MM-DD`.
- IDs: UUIDs. Bills also get a human number (see Phase 1).
- Error body for every failure:

```
{ "error": { "code": "SESSION_ALREADY_CLOSED", "message": "This session is already closed", "details": {} } }
```

| Status | Use |
|---|---|
| 400 | Request shape invalid (Zod) |
| 401 | Not logged in or token expired |
| 403 | Logged in but role not allowed |
| 404 | Not found |
| 409 | Conflict (already closed, version mismatch, duplicate) |
| 422 | Business rule broken (credit limit exceeded, stock rule, etc.) |
| 429 | Rate limited |

- **Idempotency:** operations that create money records (close session, counter sale, settle credit, recharge, stock purchase) require an `Idempotency-Key` header. Repeating a request with the same key returns the first result instead of creating a second one.
- **Concurrency:** sessions carry a `version` number. Edit and close requests send the version they saw. A mismatch returns 409 and the screen reloads.
- **Pagination:** `?limit=` and `?cursor=` on lists.
- **Server time:** session responses include `serverNow` so screens compute timers from the server clock, not the device clock.

## 6. Data rules

1. All times stored as `timestamptz` (UTC). The club time zone (`Asia/Kolkata`) lives in `club_settings`.
2. **Business date:** a bill's business date is the club-local date of `closed_at` minus the cut-off hours (default cut-off 6 am). A session closed at 1 am belongs to the previous business day.
3. Money is an integer number of paise. Check constraints stop negatives where they make no sense.
4. Financial and stock records are never deleted or edited in place. Corrections are new reversing rows.
5. Stock, credit and wallet balances are sums of append-only ledger rows.
6. Each bill line stores a snapshot of the price, rate, rule or plan used, so later changes never alter old bills.
7. Every table has `created_at`, `updated_at`. Records that staff create also have `created_by`.
8. Foreign keys everywhere. Soft-deactivate (`is_active`) rather than delete master data.
9. Every migration is a numbered, committed file. Never change the schema by hand on staging or production.

## 7. Frontend rules for a static export

Static export removes server features. Follow these or the build will fail or behave oddly.

- No server actions, no route handlers, no middleware, no `next/headers`, no server-side redirects.
- Set `trailingSlash: true` and `images: { unoptimized: true }`.
- **No dynamic route segments for runtime ids** (for example `/sessions/[id]`) because ids are not known at build time. Use query strings: `/sessions/view/?id=...`. Pages that read the query string wrap that part in `Suspense`.
- All data is fetched in the browser with a small API client that always sends credentials, retries once after a silent refresh on 401, and redirects to login if refresh fails.
- Route guards are client-side (check `/auth/me`, then role). They are not security.
- Add a `_headers` file for Cloudflare Pages with security headers: `Content-Security-Policy` (with `connect-src` limited to the API origin), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`.
- Mobile first. Large tap targets. Test every screen at phone width.
- Table board and open sessions refresh by polling every 10 to 15 seconds, paused when the browser tab is hidden.

## 8. Backend rules

- Layers: route (validation, role check) → service (business logic and transaction) → repository (SQL via Drizzle). Routes never touch the database directly.
- Every service call that changes money or stock runs in a single database transaction and writes its audit log entry in the same transaction.
- Lock rows that must not race (the session being closed, the customer's wallet) with `SELECT ... FOR UPDATE` inside the transaction.
- Request ID on every log line and returned in an `X-Request-Id` header.
- Config from environment variables, validated at startup. The API refuses to start with missing or weak secrets.
- Health endpoints: `/healthz` (process alive) and `/readyz` (database reachable).

## 9. Release and deployment rules

The frontend and API deploy separately, so for a short time an old frontend may talk to a new API (or the reverse). Always:

1. Make database changes **additive** first (add columns and tables, do not rename or drop in the same release).
2. Deploy in this order: **database migration → API → frontend**.
3. Keep the API backward compatible with the previous frontend release.
4. Remove old columns or endpoints only one release later.
5. Take a database backup before every production migration.
6. Run migrations as a separate release step, not automatically at container start, so a failed migration stops the deploy.

Generic release checklist (repeated in each phase):

- [ ] CI is green on the phase branch
- [ ] Migrations tested on a copy of staging data
- [ ] Deployed to staging (DB, then API, then web)
- [ ] Acceptance script passed on staging with your worker
- [ ] Production backup taken
- [ ] Deployed to production (DB, then API, then web)
- [ ] Smoke test passed on production
- [ ] Git tag created (for example `v0.2.0`)
- [ ] Notes added to a CHANGELOG

## 10. Billing rule defaults (apply across phases)

| Rule | Default |
|---|---|
| Rounding | Admin-configurable per table type: step (1, 5, 10, 15, 30 min), mode (up or nearest), minimum charge in minutes |
| Rounding order | Round the whole session total first, then apply free minutes |
| Discounts | Only the single best discount applies. Applies only to minutes you pay for |
| Free minutes | Used before wallet balance. Wallet before cash or credit |
| Worker manual discount or waiver | Not allowed. Admin only, with a reason |
| Closed bills | Cannot be edited. Admin can reopen, which creates reversing entries |
| Credit limit | Optional per customer. Blocks new credit when exceeded |
| Negative stock | Allowed with a warning (admin can switch it off) |
