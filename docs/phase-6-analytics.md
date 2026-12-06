# Phase 6: Owner Dashboard, Credit Recovery and Day-End Closing
 
**Release:** v0.7
**Estimate:** 7 to 9 working days (was 5 to 6, the credit centre and insights added about 2 to 3 days)
**Depends on:** Phases 1 to 3 at minimum. Phases 4 and 5 add their own cards (discounts, memberships), so build this last. If those phases are not released yet, their cards simply show zero or are hidden
**Needs from you:** your opening and closing hours, how many days a credit should be allowed before it counts as overdue, how you close the cash at night today
 
## 1. Goal
 
One admin-only dashboard that answers, at a glance on a phone:
 
1. **How many hours have the tables run today?** (live, updating while sessions are running)
2. **Who owes money, how old is it, and how do I get it cleared?**
3. **How is revenue moving, day by day and month by month?**
4. **How has credit moved over time?** (given, collected, outstanding)
5. **What should I pay attention to?** (plain-language insights and a watchlist)
 
Plus a day-end closing screen to match system cash with real cash. No emailed or scheduled reports. Everything is viewed in the app.
 
## 2. Scope
 
**In**
- Live "Today" strip with total hours run, tables running now, revenue so far
- Credit Recovery Centre: what is owed, ageing, who to chase, follow-ups, settle from the dashboard
- Revenue charts with a Day or Month toggle and comparison with the previous period
- Credit history charts (outstanding over time, given versus collected)
- Insight cards written in plain language, from fixed rules (no AI guessing)
- Utilisation, peak and quiet hours, revenue per hour, items and profit, stock outlook, customers, membership, discount and rounding insights
- Control watchlist (voids, reopens, adjustments, cash differences)
- Day-end closing with expected versus counted cash
- Optional CSV download of any table (last milestone, low priority)
 
**Out**
- Emailed, WhatsApp or scheduled reports
- Forecasting and machine learning
- Staff performance scoring
- Anything visible to workers
 
## 3. Definitions (so every number means one thing)
 
| Term | Definition |
|---|---|
| Business day | Club-local date after the cut-off hour (default 6 am). "Today" always means the current business day, so a session at 1 am belongs to the previous day |
| **Hours run (played)** | Sum of the time the tables actually ran inside the business day, from session segments. Paused time is excluded, voided sessions are excluded, running sessions count up to "now". Segments that cross the cut-off are split at the cut-off. Shown as hours and minutes (for example 7 h 40 m) |
| Hours billed | Billed minutes on closed bills after rounding and minimum charge. Played minus billed shows the effect of rounding |
| Revenue (earned) | Table lines minus discount lines plus item lines on paid, non-reversed bills, by business date. Credit bills count as earned even though cash is not yet received. Recharges are reported separately as membership sales |
| Money received | Cash, UPI, wallet spend, credit collected, recharges received, shown by method |
| Outstanding credit | Sum of customers' amounts due (Phase 3 ledger) |
| Overdue | Credit older than the "overdue after N days" setting (default 15), measured with first-in-first-out matching (section 4) |
| Utilisation | Hours run divided by hours available (tables × opening hours). The screen states which opening hours it used |
| Yield | Table revenue divided by hours run |
 
## 4. Credit ageing and clearing rules
 
1. **First-in-first-out:** payments, write-offs and adjustments reduce the **oldest** unpaid charges first. What remains unpaid keeps the date of its original charge, so ageing shows how long money has really been owed.
2. **Reversals** (from a reopened bill) cancel the specific charge for that bill first, then the normal first-in-first-out rule applies to everything else.
3. **Ageing buckets:** 0 to 7 days, 8 to 30, 31 to 60, over 60. The **overdue** line uses the setting (default 15 days).
4. **Opening balances** use the date given in the import file (add an optional `since` column, see Phase 3 changes below). With no date, the import date is used and the screen marks them "date unknown".
5. **Computation:** done in the API service from each customer's ledger rows (a few hundred at most per customer), covered by fixture tests. Do not hand-write one giant SQL query for this unless it proves slow.
6. **Follow-ups:** the owner can record a note and a promised date against a customer ("will pay Friday"). Due follow-ups show a badge on the day.
7. **At-risk flag:** a customer is flagged when dues are overdue **and** they have not visited for 30 days.
8. **Write-off candidates:** dues older than 180 days with no visit for 90 days are listed for an admin decision. The write-off itself uses the Phase 3 write-off action with a reason, and is never automatic.
9. **Credit target (optional):** an admin can set a target such as "keep outstanding below ₹20,000". The Credit Centre shows progress against it.
10. **Settling from the dashboard** uses the same settlement action as Phase 3 (same validation, audit log, idempotency). The dashboard adds no new way to change money.
 
## 5. Dashboard layout (top to bottom, mobile first)
 
### 5.1 Today strip (refreshes every 30 seconds, admin only)
- **Hours run today** (largest figure), with a small breakdown by table and by table type
- **Running now:** "2 of 4 tables", each with customer and elapsed time
- **Earned today:** closed bills, plus a separate line "running now (estimate)"
- **Received today:** cash, UPI, wallet
- **Credit today:** given and collected, with a net figure
- **Compared with a normal day:** hours and revenue against the average of the last four same weekdays, as a percentage
 
### 5.2 Credit Recovery Centre
- **Header figures:** total outstanding, customers with dues, overdue amount, collected this month, given this month, collection rate this month, and progress to the target if one is set
- **Ageing bar:** the four buckets, tap one to filter the list
- **"To clear" list:** one row per customer, sorted by overdue days then amount. Each row shows the amount due, overdue amount, oldest unpaid date, last payment date, last visit, credit limit used, follow-up note and date, with these actions: **Settle** (opens the Phase 3 dialog), **Call** (phone link), **Follow-up** (add or update note and date)
- **Filters:** overdue only, at risk, near limit (90% or more), no follow-up set
- **Write-off candidates:** a separate short list at the bottom
- **Customer drill-down:** tap a name to see that customer's ledger and a small chart of their balance over time
 
### 5.3 Revenue
- **Chart with a Day or Month toggle**
  - Day: last 30 business days
  - Month: last 12 months
  - Stacked columns for table, item and membership sales
  - A line for the previous period (previous 30 days, or the same months last year when available)
  - A seven-day moving average line in Day view
- **Weekday pattern:** average revenue per weekday over the last eight weeks
- **Payment mix:** cash, UPI, wallet, credit for the selected period
 
### 5.4 Credit history
- **Outstanding credit over time:** line chart, Day or Month toggle
- **Given versus collected:** paired columns per day or month, with the collection rate (collected ÷ given) shown beneath
 
### 5.5 Insight cards
Up to six plain-language cards, ranked by importance, each linking to the detail. See section 7.
 
### 5.6 Detail sections (tabs or accordions)
- Utilisation and peak hours
- Items, profit and stock outlook
- Customers
- Memberships and discounts
- Watchlist
 
Chart rules: the same fonts, label colours and number formats on every chart. Rupee amounts in the Indian grouping (₹1,25,000). Every chart has a "View table" option showing the exact numbers behind it.
 
## 6. Insights and what they show
 
### Tier A: build in this phase
 
| Insight | What it shows | Why it helps |
|---|---|---|
| Utilisation per table | Hours run and percentage of available hours, per table and per type | Which tables earn their keep, whether you need a fifth table or fewer Medium ones |
| Peak and quiet hours | Heat map of play minutes by weekday and hour | Staffing, and where to place a discount |
| Revenue per hour (yield) | Table revenue divided by hours run, by table type and by weekday | Shows whether discounts and rounding are costing you |
| Average session and bill | Average session length, average bill, trend over time | Spots shifts in customer behaviour |
| Items and profit | Quantity, revenue, cost, profit and margin per product, top and bottom ten | What to stock more of, what to stop buying |
| Stock outlook | Days of stock left at the last 14 days' sales rate, and "dead stock" with no sale for 30 days | Avoid running out of cigarettes on a busy night, avoid money tied up in slow items |
| Customers | Top customers by spend and by hours (30 and 90 days), new versus returning, customers not seen for 30 days (with their dues or wallet balance) | Know your regulars, win back lapsed members |
| Discount effectiveness | Discount given per rule, hours played inside discount windows compared with the same windows over the previous four weeks | Did the offer fill empty hours or just cut your income |
| Membership | Sales by plan, wallet money held, free minutes expiring in 7 days, members' share of hours | How much service you owe, which plans sell |
| Rounding effect | Extra billed minutes caused by rounding, and the money it brought in | Check the rounding setting is fair and earning what you think |
| Control watchlist | Voids, reopens, manual adjustments and item removals by user, negative stock adjustments, day-end cash differences, each against the four-week average | Early warning of mistakes or leakage |
 
### Tier B: later, only if wanted
Forecasting, visit frequency cohorts, price change simulator, table-level maintenance reminders by hours run.
 
## 7. Insight cards (fixed rules, no guessing)
 
Each card is produced by a simple rule over real data, with thresholds in settings. A card always states its window ("over the last 4 weeks").
 
| Card | Rule (default threshold) |
|---|---|
| Credit overdue | Overdue amount above zero: "₹X is owed by N customers for more than 15 days" |
| Heavy credit today | Credit given today above twice the average of the last four same weekdays |
| Near credit limit | Customers using 90% or more of their limit |
| At-risk dues | Overdue and no visit in 30 days |
| Low or running out | Products projected to run out within 3 days, or already negative |
| Quiet slot | A weekday time band of 3 or more hours where utilisation was below 25% over the last 4 weeks: "Tuesday 2 to 5 pm tables are mostly idle. A discount could help" |
| Today versus normal | Revenue or hours more than 20% above or below the typical same-weekday figure at this time of day |
| Cash difference | Day-end cash differed by more than a set amount on two or more days this week |
| Unusual voids or reopens | More than 3 voids plus reopens today, or double the usual count |
| Free minutes expiring | Members with free minutes expiring within 7 days |
| Dead stock | Products with stock and no sale in 30 days |
 
Rules run when the dashboard loads. Results are not stored.
 
## 8. Day-end closing (unchanged in purpose)
 
1. **Business date everywhere.** Cut-off hour applies to hours, revenue, credit and closing.
2. **Cash expected for a business date:** opening float + cash payments on bills + cash recharges + cash credit settlements − cash paid out of the till.
3. **UPI expected:** UPI payments, recharges and settlements for the date (for matching with your UPI statement).
4. **Closing:** admin enters counted cash and notes. The system stores expected, counted and the difference, and states it plainly ("₹150 short").
5. Closing does not lock bills. A bill reopened for an already closed day shows a warning and is logged. Admin can reopen a closing with a reason.
6. The dashboard shows a reminder when the previous business day has not been closed.
 
## 9. Database changes
 
| Change | Detail |
|---|---|
| `club_settings` add | `opening_time`, `closing_time` (or `open_hours_per_day` if you are open around the clock), `credit_overdue_days` (default 15), `credit_target_paise` (nullable), `insight_settings` jsonb (thresholds in section 7) |
| `credit_followups` | `id`, `customer_id`, `note`, `promised_on` (date, nullable), `status` ('open' or 'done'), `created_by`, `created_at`, `done_at` |
| `day_closings` | `id`, `business_date` (unique), `opening_float_paise`, `expected_cash_paise`, `counted_cash_paise`, `difference_paise`, `expected_upi_paise`, `notes`, `closed_by`, `closed_at`, `reopened_at`, `reopen_reason` |
| `cash_entries` | `id`, `business_date`, `type` ('float', 'cash_out', 'cash_in'), `amount_paise`, `reason`, `created_by`, `created_at` |
| Indexes | `bills(business_date, status)`, `bill_lines(bill_id, line_type)`, `session_segments(started_at, ended_at)`, `payments(received_at)`, `credit_ledger(customer_id, created_at)`, `credit_ledger(business_date)`, `wallet_transactions(business_date)`, `stock_movements(product_id, created_at)` |
| Optional | `daily_summaries` (business_date, hours run, revenue split, credit given, collected, outstanding at end of day, bills). Add and fill nightly **only if** the charts take more than about a second on a year of data. Otherwise leave it out |
 
Everything else is computed from existing tables.
 
### Changes needed in earlier phases (small)
- **Phase 3 opening-balance import:** add an optional `since` date column. The ledger entry's date and business date use it, so ageing is right from day one. Update the import script and its dry run.
 
## 10. API (all admin only)
 
| Method | Path | Notes |
|---|---|---|
| GET | `/dashboard/today` | Live tiles: hours run (total, per table, per type), running tables, earned, received, credit today, comparison with typical day. Includes `serverNow` |
| GET | `/dashboard/revenue` | Query: `granularity` (day or month), `from`, `to`, `compare` (previous). Returns series for tables, items, memberships, the comparison series, moving average |
| GET | `/dashboard/revenue/weekday-pattern` | Average per weekday, last 8 weeks |
| GET | `/dashboard/payment-mix` | By method for a range |
| GET | `/dashboard/credit/overview` | Totals, overdue, ageing buckets, collected and given this month, collection rate, target progress |
| GET | `/dashboard/credit/customers` | The "to clear" list with filters and sorting |
| GET | `/dashboard/credit/history` | Query: `granularity`, `from`, `to`. Series for outstanding at end of period, given, collected |
| GET | `/dashboard/credit/customers/:id/history` | Balance over time for one customer |
| GET | `/dashboard/credit/writeoff-candidates` | |
| GET, POST, PATCH | `/dashboard/credit/followups` | Create, complete, list due |
| POST | `/customers/:id/settlements` | The existing Phase 3 endpoint, used by the Settle button |
| GET | `/dashboard/insights` | Rule-based cards with window and link |
| GET | `/dashboard/utilisation` | Per table and type, with the opening hours used |
| GET | `/dashboard/peak-hours` | Weekday by hour matrix |
| GET | `/dashboard/yield` | By type and weekday |
| GET | `/dashboard/sessions-summary` | Average length and bill, trend |
| GET | `/dashboard/items` | Quantity, revenue, cost, profit, margin |
| GET | `/dashboard/stock-outlook` | Days of stock left, dead stock |
| GET | `/dashboard/customers` | Top, new versus returning, lapsed |
| GET | `/dashboard/memberships` | Sales by plan, liabilities, expiring |
| GET | `/dashboard/discounts` | Given per rule, window uplift |
| GET | `/dashboard/rounding` | Extra minutes and money from rounding |
| GET | `/dashboard/watchlist` | Voids, reopens, adjustments, removals by user, cash differences, with four-week averages |
| GET, POST | `/day-closing/:date` | Expected totals with breakdown, save counted cash and notes |
| POST | `/day-closing/:date/reopen` | Reason required |
| POST | `/cash-entries` | Float, cash out, cash in |
| GET | `/dashboard/export/:table.csv` | Optional CSV of any table behind a chart |
 
Settings: `PATCH /settings` (admin) adds the new fields above.
 
Performance: dashboard queries read bounded date ranges. If useful, cache heavy responses in memory for 30 to 60 seconds. Never cache the Today strip or the credit list.
 
## 11. Task checklist
 
### Milestone 6.1: Definitions and queries
- [ ] Confirm opening hours, overdue days, optional target with the owner
- [ ] Hours-run query with segment splitting at the cut-off, running segments up to now, paused and void excluded
- [ ] Revenue by day and month by business date
- [ ] Credit history queries (given, collected, outstanding at each period end)
- [ ] First-in-first-out ageing service with reversal handling
- [ ] Indexes, then `EXPLAIN` against a generated year of data
- [ ] Fixture tests with exact expected figures
 
### Milestone 6.2: Today strip and revenue charts
- [ ] `/dashboard/today` and `/dashboard/revenue` endpoints
- [ ] Today strip with 30-second refresh and a live timer for running tables
- [ ] Revenue chart with Day or Month toggle, comparison line, moving average
- [ ] Weekday pattern and payment mix
- [ ] Admin-only route test coverage
 
### Milestone 6.3: Credit Recovery Centre
- [ ] Overview, ageing bar, "to clear" list with filters
- [ ] Settle button connected to the Phase 3 dialog and refresh after saving
- [ ] Follow-ups (add, complete, due badge)
- [ ] Write-off candidates list
- [ ] Credit history charts and customer drill-down chart
- [ ] Optional target and progress bar
 
### Milestone 6.4: Insights
- [ ] Utilisation, peak hours, yield, sessions summary
- [ ] Items and profit, stock outlook
- [ ] Customers, memberships, discounts, rounding effect
- [ ] Watchlist
- [ ] Insight cards engine with thresholds and fixture tests for each rule
- [ ] "View table" for every chart
 
### Milestone 6.5: Day-end closing
- [ ] Cash entries and the closing screen
- [ ] Closings history, warning on reopening a bill for a closed day
- [ ] Reminder for an unclosed previous day
 
### Milestone 6.6: Check against reality
- [ ] Compare one real week in Excel with the dashboard
- [ ] Walk through credit clearing with real balances on staging
- [ ] Do a real day-end closing
- [ ] Phone check: the dashboard is readable and fast on mobile data
- [ ] Optional: CSV download
 
## 12. Tests required
 
- **Hours run:**
  - Several sessions on several tables add up correctly
  - A running session counts up to now and changes between two calls
  - Paused time and voided sessions are excluded
  - A session crossing the cut-off hour is split between two business days
  - A session moved between tables counts under each table's own time
- **Revenue:** day and month totals equal the sum of bill totals for the range. Reversed bills are excluded. A bill reopened and closed again counts once. Month boundaries use business dates
- **Credit:**
  - First-in-first-out ageing with partial payments, write-offs and adjustments
  - Reversal cancels the right charge
  - Outstanding at any date equals the ledger sum up to that date
  - Given and collected per period equal ledger sums
  - Opening balance with and without a `since` date
- **Insight rules:** each rule has a test where it fires and a test where it does not
- **Stock outlook:** days left matches the sales rate. Dead stock excludes products with no stock
- **Day-end:** expected cash includes cash bills, cash recharges, cash settlements and subtracts cash out
- **Authorization:** every dashboard, closing and cash endpoint returns 403 for workers. The route-table test covers them
- **Performance:** each dashboard endpoint responds in about a second on a generated year of data
- **UI:** Playwright check that the Settle button reduces the dashboard's outstanding total
 
## 13. Acceptance criteria
 
- [ ] The Today strip shows total hours run, and the figure grows while a session is running
- [ ] Hours run for a day equals the sum of the played minutes of that day's sessions, checked by hand for a real day
- [ ] Credit Recovery Centre total outstanding equals the sum of customers' dues from Phase 3
- [ ] Ageing buckets match a manual first-in-first-out calculation for at least three real customers
- [ ] Settling from the dashboard reduces the customer's due and the outstanding total immediately, and the entry shows in the customer ledger and audit log
- [ ] The revenue chart switches between Day and Month and its totals match the bills
- [ ] The credit history chart shows outstanding, given and collected, and its latest outstanding value equals today's total outstanding
- [ ] Insight cards appear only when their rule is met, and each states its window
- [ ] Day-end expected cash matches a manual calculation for a real day, and the difference is stated clearly
- [ ] A worker cannot open the dashboard or any report or closing screen, and the API refuses their calls
- [ ] Dashboard is readable and loads in a few seconds on a phone
 
## 14. Decisions with defaults (change before building)
 
| Question | Default |
|---|---|
| What does "hours run" mean? | Actual played time, not billed time. Billed hours appear in the details |
| Opening hours for utilisation | Entered in settings. Until entered, 24 hours a day is used and the screen says so |
| Credit overdue after how many days | 15 |
| Credit target | None until set |
| Show per-user numbers in the watchlist | Yes, admin only, shown as counts against the four-week average |
| Month chart comparison | Previous 12 months if available, else the previous period |
| CSV download | Included as the last, optional milestone |
 
## 15. Release steps
 
Follow the checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.7.0`.
 
## 16. Risks and notes
 
| Risk | Note |
|---|---|
| Revenue and cash received differ | Show both clearly. Credit given explains most of the gap |
| Ageing looks wrong for old balances | Needs the `since` date in the opening import. Otherwise marked "date unknown" |
| Slow dashboard | Indexes first, short caching second, summary table only if needed |
| Too many numbers | Cards and the Today strip come first. Detail sections stay folded until opened |
| Owner chases customers too hard or too late | Follow-ups and the at-risk flag help. Write-off remains a manual, reasoned decision |
| Workers feel watched | The watchlist is admin only and shows patterns, not accusations. Tell staff that all changes are logged |
 