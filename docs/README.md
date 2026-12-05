# Snooker Club Management System: Build Plan

Planning documents only. No code is written until you start each phase.

Work through the files in order. Each phase ends with a release you can use, test and ship before starting the next one.

## Files

| File | What it covers | Estimate (working days) |
|---|---|---|
| [00-architecture-and-conventions.md](00-architecture-and-conventions.md) | Stack, repo layout, auth design, API rules, data rules, release rules. Read first, refer back often | n/a |
| [phase-0-foundation.md](phase-0-foundation.md) | Repo, CI, API skeleton, login with JWT cookies, users and roles, audit log, infrastructure, empty app deployed | 4 to 6 |
| [phase-1-core-billing.md](phase-1-core-billing.md) | Tables, prices, products, sessions with timer, items, billing engine, counter sales, cash and UPI payments | 10 to 14 |
| [phase-2-inventory.md](phase-2-inventory.md) | Box purchases, loose-unit stock, automatic deduction, adjustments, low-stock alerts | 4 to 5 |
| [phase-3-customers-credit.md](phase-3-customers-credit.md) | Customer records, pay-later credit ledger, limits, settlements | 3 to 4 |
| [phase-4-discounts.md](phase-4-discounts.md) | Time and table based discount rules applied automatically | 4 to 5 |
| [phase-5-membership.md](phase-5-membership.md) | Plans, wallet recharge, free minutes, expiry | 6 to 8 |
| [phase-6-analytics.md](phase-6-analytics.md) | Dashboard, reports, day-end closing, Excel export | 5 to 6 |
| [phase-7-golive-hardening.md](phase-7-golive-hardening.md) | Data import, security review, backups drill, training, parallel run, cut-over | 5 to 10 |

Rough total: 42 to 58 working days for one person building part-time. These are estimates and should be revised after Phase 1.

## Release map

| Release | After phase | What the club can do |
|---|---|---|
| v0.1 | 0 | Staff log in on a phone. Nothing else yet |
| v0.2 | 1 | Run tables, bills and counter sales (cash and UPI) without Excel |
| v0.3 | 2 | Stock is tracked automatically |
| v0.4 | 3 | Pay-later players are tracked and settled |
| v0.5 | 4 | Happy-hour style discounts apply automatically |
| v0.6 | 5 | Memberships with wallet and free minutes |
| v0.7 | 6 | Owner dashboard and day-end closing |
| v1.0 | 7 | Excel retired, system is the official record |

Earliest sensible pilot: after Phase 3 (v0.4). Pay-later players are a daily reality at a club, so a pilot without credit tracking would still need Excel next to it. Phases 4 to 6 can then be released while the club is already using the system.

## How to work through a phase

1. Read the whole phase file once.
2. Create a Git branch or milestone for the phase.
3. Tick off the task checklist in order. Milestones inside a phase are small, testable steps.
4. Write the tests listed in the phase as you go, not at the end.
5. Deploy to staging. Run the acceptance script with your worker.
6. Follow the release steps. Tag the release.
7. Do not start the next phase until every acceptance item is ticked.

## Decisions made for you (change any you disagree with)

| # | Decision | Reason |
|---|---|---|
| 1 | Monorepo with pnpm workspaces: `clubmgmtapis`, `clubmgmtui` | One repository with multiple projects |
| 2 | API framework: Nodejs with TypeScript |
| 3 | Login by **username and password** (not email) | Workers may not have email addresses |
| 4 | Both frontend and API on subdomains of **one custom domain**, for example `app.yourclub.in` and `api.yourclub.in` | Cookies only work reliably when both sides share a registrable domain. See the architecture file |
| 5 | API container host and Postgres provider chosen in Phase 0 from a short list | You said "somewhere in the cloud". The requirements are listed in Phase 0 |
| 6 | Business-rule defaults from the earlier technical plan (section 14) stay in force | Listed again in each phase where they matter |
| 7 | No offline mode, no GST, no printing in v1 | Reliable internet, and GST was marked "later" |

## Things I need from you during the build

| When | What |
|---|---|
| Before Phase 0 | A domain name you control, and a Cloudflare account |
| Before Phase 1 | Real table rates, billing rounding choice, product list with prices |
| Before Phase 2 | Current stock counts, box sizes for each product |
| Before Phase 3 | List of customers who owe money and how much |
| Before Phase 4 | The discount offers you currently run |
| Before Phase 5 | The membership plans you want to offer |
| Before Phase 7 | A sample of your Excel sheet and a worker available for training |

## Out of scope for v1 (backlog)

GST invoices, printed or WhatsApp bills, offline mode, online payments integration, customer-facing app, SMS or WhatsApp reminders for credit, multiple branches.
