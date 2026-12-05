# Phase 6: Dashboard, Reports and Day-End Closing

**Release:** v0.7
**Estimate:** 5 to 6 working days
**Depends on:** Phases 1 to 3 at minimum. Phases 4 and 5 add their own report lines, so build this last
**Needs from you:** which numbers you look at every day, and how you close the cash at night today

## 1. Goal

The owner sees how the club is doing at a glance, and closes each business day by matching system totals with real cash. Workers see none of this.

## 2. Scope

**In**
- Admin-only dashboard with date range selector
- Revenue by tables, items and memberships
- Table utilisation and peak hours
- Top items and profit per item
- Credit pending and wallet liability
- Low-stock summary
- Cash and UPI collection summary
- Day-end closing with expected versus counted cash
- Excel (and CSV) export of the main reports

**Out**
- Scheduled emailed reports
- Forecasting
- Staff performance scoring

## 3. Business rules to implement

1. **Business date everywhere.** Every report groups by `business_date` (club-local date after the cut-off), not by calendar date.
2. **What counts as revenue:**
   - Table revenue: table lines minus discount lines on paid bills (not reversed bills)
   - Item revenue: item lines
   - Membership revenue: recharge amounts recognised when received (as cash-in), reported separately from play revenue
   - Wallet spending is shown as a payment method of play and item revenue and is **not** counted again as new revenue
3. **Money received** (a different view from revenue): cash, UPI, wallet spends, credit given, credit collected, recharges received. Credit given is revenue earned but not yet received.
4. **Reversed bills** are excluded from totals. Reopened and re-closed bills count once, at their latest close.
5. **Profit per item:** (unit price − unit cost snapshot) × quantity, from `bill_lines`. Table time has no cost in v1.
6. **Utilisation:** hours played per table over the range divided by hours the club was open. "Open hours" is a setting you give (default: 24 hours per day, or enter opening hours in settings) and the report states which it used.
7. **Peak hours:** minutes of play grouped by hour of day and day of week, computed from session segments split at hour boundaries in club time.
8. **Cash expected for a business date:** opening float + cash payments on bills + cash recharges + cash credit settlements − cash refunds or payouts recorded. If you pay cash expenses from the till, add a small "cash out" entry type in this phase.
9. **Day-end closing:** admin enters counted cash and notes. The system stores the expected amount, counted amount and difference. Closing a day does not lock bills, but any bill reopened for a closed day shows a warning and is logged. Admin can reopen a closing record with a reason.
10. **Only admin** can see reports, closings and exports. Both the API and the pages enforce this.

## 4. Database changes

| Table | Columns |
|---|---|
| `day_closings` | `id`, `business_date` (unique), `opening_float_paise`, `expected_cash_paise`, `counted_cash_paise`, `difference_paise`, `expected_upi_paise`, `notes`, `closed_by`, `closed_at`, `reopened_at`, `reopen_reason` |
| `cash_entries` | `id`, `business_date`, `type` ('cash_out', 'cash_in', 'float'), `amount_paise`, `reason`, `created_by`, `created_at` (small helper for till payouts and opening float) |
| `club_settings` add | `open_hours_per_day` (default 24) or `opening_time` and `closing_time` |

Indexes for reporting: `bills(business_date, status)`, `bill_lines(bill_id, line_type)`, `session_segments(started_at)`, `payments(received_at)`, `credit_ledger(business_date)`, `wallet_transactions(business_date)`.

Reports are plain SQL queries over the existing tables. Add materialized views or summary tables only if a report becomes slow with real data.

## 5. API

All endpoints are **admin only**.

| Method | Path | Notes |
|---|---|---|
| GET | `/reports/summary?from&to` | Revenue split, received money split, bill count, average bill, credit given and collected |
| GET | `/reports/revenue-trend?from&to&groupBy=day|week|month` | Series for the chart |
| GET | `/reports/utilisation?from&to` | Hours per table and percentage of open hours |
| GET | `/reports/peak-hours?from&to` | Matrix by day of week and hour |
| GET | `/reports/items?from&to` | Quantity, revenue, cost, profit per product, top and bottom |
| GET | `/reports/payments?from&to` | By method and by user who received it |
| GET | `/reports/credit` | Outstanding by customer, aging buckets (0 to 7, 8 to 30, 30+ days) |
| GET | `/reports/liabilities` | Wallet balances and outstanding free minutes |
| GET | `/reports/stock` | Current stock and low-stock list |
| GET | `/reports/discounts?from&to` | Discount given by rule |
| GET | `/day-closing/:date` | Expected totals for the date, with a breakdown |
| POST | `/day-closing/:date` | Save counted cash and notes |
| POST | `/day-closing/:date/reopen` | Reason required |
| POST | `/cash-entries` | Opening float, cash out, cash in |
| GET | `/exports/:report.xlsx?from&to` | Excel export of a chosen report (a CSV option too) |

## 6. Frontend (admin only)

- **Dashboard:**
  - Date range presets: Today, Yesterday, This week, This month, Custom
  - Summary tiles: total revenue, table revenue, item revenue, memberships sold, received in cash, received by UPI, credit given today, credit pending now
  - Revenue trend chart
  - Utilisation per table and a peak-hours heat map
  - Top items table with profit
  - Low-stock and wallet-liability cards
- **Reports:** one page with tabs for each report above, with filters and an Export button
- **Day-end closing:** a guided screen: date, opening float, system expected cash and UPI with a breakdown (cash bills, cash recharges, cash settlements, cash out), enter counted cash, see the difference in plain words ("₹150 short"), add notes, close
- **Closings history:** list with differences highlighted

Chart rule: use the same label, font and colour style on every chart. Keep charts to a small number: revenue trend (line or bar), utilisation (bars), peak hours (heat map).

## 7. Task checklist

### Milestone 6.1: Query layer
- [ ] Reporting queries with fixtures and exact expected numbers
- [ ] Indexes added and checked with `EXPLAIN` against a realistic amount of seed data (a year of data)
- [ ] Reconciliation test: summary revenue equals the sum of bill totals for the range

### Milestone 6.2: Endpoints
- [ ] Reports endpoints, admin only, with route-table test coverage
- [ ] Cash entries and day-closing endpoints
- [ ] Excel export endpoint

### Milestone 6.3: Dashboard and reports UI
- [ ] Dashboard with tiles and charts
- [ ] Report tabs and export buttons
- [ ] Mobile layout check (the owner will often look at this on a phone)

### Milestone 6.4: Day-end closing
- [ ] Guided closing screen
- [ ] History list
- [ ] Warning when a bill for a closed day is reopened

### Milestone 6.5: Real data check
- [ ] Compare one real week from Excel with the system's report
- [ ] Do a real day-end closing with the counted cash

## 8. Tests required

- SQL fixtures with exact expected figures for every report, including reversed bills, reopened bills, credit bills, wallet spends, recharges and discounts
- Business-date boundary: a session closed at 1:30 am lands on the previous business date
- Day-end expected cash includes cash bills, cash recharges, cash settlements, minus cash out
- Authorization: every report and closing endpoint returns 403 for workers
- Export files open and contain the same figures as the screen
- Performance: main reports respond within about a second on a year of generated data

## 9. Acceptance criteria

- [ ] Dashboard totals for a chosen day equal the sum of that day's bills
- [ ] Reversed bills never appear in totals
- [ ] Recharges show as membership sales and are not mixed into table revenue
- [ ] Day-end expected cash matches a manual calculation for a real day
- [ ] The system states the difference between counted and expected cash clearly
- [ ] A worker cannot open the dashboard, reports or closing screens, and the API refuses their calls
- [ ] Excel export matches the on-screen numbers
- [ ] Dashboard is readable on a phone

## 10. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.7.0`.

## 11. Risks and notes

| Risk | Note |
|---|---|
| Disagreement between revenue and cash received | Show both views side by side and label them clearly |
| Slow reports | Indexes first, then summary tables, only if needed |
| Opening hours unknown | Make utilisation state its assumption on screen |
| Cash discrepancies | Differences are recorded, not hidden. Closings are visible in history |
