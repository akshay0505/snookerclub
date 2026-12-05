# Phase 7: Go-Live and Hardening

**Release:** v1.0
**Estimate:** 5 to 10 working days, plus the parallel-run period (1 to 2 weeks of calendar time)
**Depends on:** All earlier phases accepted. If you start the pilot earlier (after Phase 3), do the import and training steps then and use this file as a checklist for the final cut-over
**Needs from you:** a sample of your Excel sheet, current balances and stock, and a worker available for training

## 1. Goal

Make the system the official record of the club. Move real data in safely, prove the numbers match Excel for a period, train staff, close security and backup gaps, and retire the spreadsheet with a rollback plan.

## 2. Scope

**In**
- Data import tools (products, customers, opening balances, opening stock)
- Security review and fixes
- Backup, restore and disaster drill
- Monitoring and alerts
- Performance and reliability checks
- Staff training material
- Parallel run with daily reconciliation
- Cut-over and rollback plan
- Runbook and post-launch support

**Out**
- New features (put them on the backlog)

## 3. Data import

Build small command-line scripts in the API package (not public endpoints), each with a **dry run** that reports problems and writes nothing.

| Import | Source | Result |
|---|---|---|
| Products | CSV: name, category, unit, selling price, cost price, units per box, low-stock level | Product records |
| Customers | CSV: name, phone | Customer records, duplicates flagged |
| Credit balances | CSV: customer, amount due | `opening` ledger entries |
| Stock | Physical count per product | `opening` stock movements |
| Wallet balances (if you already run a membership on paper) | CSV: customer, balance, free minutes, expiry | Wallet recharge-like entries with reason "opening" |

Rules:
- Run on a copy of production data first
- Imports are one-time per business date, with a record of who ran them and the source file name
- Keep the original CSV files in a safe folder
- After import, compare totals with Excel (count of customers, total credit, stock for a sample)

## 4. Security review checklist

- [ ] Cookies are HttpOnly, Secure, SameSite=Lax on production, and no token is visible to JavaScript
- [ ] CORS allows only the production web origin
- [ ] Origin check and `X-Requested-With` enforced
- [ ] Rate limits on login and on write endpoints
- [ ] Route table test confirms every route has a role rule
- [ ] Workers confirmed blocked from admin endpoints by an automated test run against staging
- [ ] No cost prices, reports or user data leak in worker responses (response snapshot tests)
- [ ] Secrets only in environment variables of the hosts and in CI. None in Git history (scan the repository)
- [ ] Strong random JWT secrets, different for access and refresh, different per environment
- [ ] Dependency audit run and critical issues fixed
- [ ] HTTP security headers verified (CSP, no framing, no sniffing)
- [ ] Database user for the API has only the permissions it needs. TLS required
- [ ] The database is not open to the whole internet (restrict by network or provider settings where available)
- [ ] Error responses do not leak stack traces. Logs do not contain passwords or tokens
- [ ] Admin accounts have strong unique passwords. Default and test accounts removed
- [ ] Password reset flow tested. Last-admin protection tested

## 4a. Backups and recovery

- [ ] Automated daily database backups enabled for production, retention at least 7 days (30 if offered)
- [ ] Point-in-time restore confirmed available
- [ ] A separate scheduled export (full dump) copied to storage under your control, weekly at minimum
- [ ] **Restore drill:** restore the latest backup into a scratch database, run the API against it, check bills and balances
- [ ] Document recovery steps and how long a restore takes
- [ ] Define targets: how much data loss is acceptable (suggest less than 1 day) and how long the club can run on paper (suggest 4 hours)
- [ ] Rollback steps for the API (previous image) and the web app (previous Cloudflare deployment) tested

## 5. Monitoring and reliability

- [ ] Uptime check on `/healthz` and `/readyz` with phone alerts
- [ ] Sentry alerts for API and web errors
- [ ] Log retention long enough to investigate a month-old dispute
- [ ] Container restart policy and resource limits set
- [ ] Database connection pool sized to the database plan
- [ ] Basic load check: ten staff devices polling the board while closing bills, with no errors
- [ ] **Paper fallback procedure:** a one-page sheet for an outage (write start times, items, payments), and how to enter them afterwards with a backdated start time and correct business date

## 6. Training

Prepare a one-page guide with screenshots for the worker, and a short guide for the owner. Topics:

**Worker**
- Log in, change password, install on the home screen
- Start a session, add items, pause, move table
- Close and take payment (cash, UPI, split, credit, wallet)
- Counter sale
- Customers, settling credit, recharging a membership
- What to do when something is wrong (do not delete, tell the owner, use the paper fallback)

**Owner**
- Prices, products, stock purchases, adjustments
- Discounts and membership plans
- Reopen and void rules, audit log
- Dashboard, reports, day-end closing

Practise with the worker on staging for an hour using the acceptance scripts from each phase.

## 7. Parallel run plan

Duration: 1 to 2 weeks. Use the new system as the primary tool and keep the Excel sheet in step.

Daily routine:
1. Worker enters every session in the new system
2. Owner (or worker) also enters in Excel
3. At closing, compare: number of bills, total table revenue, item revenue, cash, UPI, credit given, credit collected
4. Record differences in a simple log with the cause (system bug, data entry mistake, rounding rule difference)
5. Fix bugs immediately. Confirm rule differences with the owner and change settings if the system is right

Stop the parallel run when **three consecutive days** match, with no unexplained differences.

## 8. Cut-over plan

1. Choose a quiet day and time (for example, early morning before opening)
2. Final import of balances and a **fresh physical stock count** as opening stock
3. Freeze Excel (make a read-only copy and store it)
4. Switch all staff to the new system only
5. Keep the paper fallback sheet at the counter for the first week
6. Day-end closing in the system every night from now on

**Rollback:** if a serious defect blocks operations, switch to paper sheets and Excel, fix and re-enter later. Because the system's data is intact, re-entry is the only cost. Decide in advance who makes the call (the owner) and the threshold (cannot bill a customer for more than 15 minutes).

## 9. Post-launch support

- [ ] First week: check errors and audit log every evening
- [ ] Review discrepancies from day-end closings
- [ ] Collect staff feedback on slow or confusing screens, record in a backlog
- [ ] After two weeks: review performance, backups, costs, and decide the backlog for the next release (GST, printing, WhatsApp bills, offline mode)

## 10. Runbook (docs/runbook.md must be complete)

- How to deploy and roll back (API and web)
- How to run migrations and what to do if one fails
- How to rotate JWT secrets and database credentials (rotating the JWT secrets logs everyone out)
- How to restore from backup
- How to create or reset an admin
- How to read logs and find a request by ID
- Contacts and accounts (domain, Cloudflare, container host, database provider, GitHub, Sentry), and who has access
- Monthly costs and renewal dates (domain)

## 11. Task checklist

### Milestone 7.1: Import tools
- [ ] Scripts with dry run for products, customers, credit, stock (and wallets if needed)
- [ ] Rehearse on a copy of production and compare totals

### Milestone 7.2: Security and recovery
- [ ] Work through the security checklist and fix gaps
- [ ] Complete the backup and restore drill
- [ ] Complete monitoring and alerts

### Milestone 7.3: People
- [ ] Write the training guides
- [ ] Train the worker and the owner
- [ ] Prepare the paper fallback sheet

### Milestone 7.4: Parallel run and cut-over
- [ ] Run the parallel run with daily reconciliation
- [ ] Complete three clean days
- [ ] Execute the cut-over plan
- [ ] Tag `v1.0.0`

### Milestone 7.5: Support
- [ ] Daily checks in week one
- [ ] Two-week review and backlog

## 12. Acceptance criteria

- [ ] Imported customers, balances and stock match the source files
- [ ] Three consecutive days of parallel run with no unexplained differences
- [ ] A restore from backup has been done and the app worked against it
- [ ] Every item in the security checklist is ticked or has a written reason
- [ ] The worker can run a full shift unaided
- [ ] Alerts reach your phone when the API is stopped on purpose
- [ ] Rollback steps have been tried for the API and the web app
- [ ] Excel is archived read-only

## 13. Risks and notes

| Risk | Note |
|---|---|
| Staff resist the new system | Keep screens short, train on real scenarios, and keep the paper fallback visible |
| Hidden rules in the Excel sheet | Use the parallel run to find them. Add each as a rule or setting |
| Data import errors | Dry runs, reconciliation and keeping source files |
| Provider outage | Uptime alerts, paper fallback, tested restore. Consider a short status note on the login page for staff |
| Secrets exposed | Rotation steps in the runbook. Do it immediately if in doubt |
