# Phase 1: Core Billing

**Release:** v0.2
**Estimate:** 10 to 14 working days
**Depends on:** Phase 0 complete and accepted
**Needs from you:** real table rates, your rounding choice, product list with selling and cost prices

## 1. Goal

Replace the Excel session sheet. Staff can run the four tables, add items, close sessions with a correct bill, take cash or UPI payments, and make counter sales. Admin controls prices. Stock tracking, credit, discounts and membership come later, but the billing engine is built so they plug in without rewriting it.

## 2. Scope

**In**
- Table types, table rates (with history), tables
- Products (price list, no stock yet)
- Minimal customers (name and optional phone)
- Sessions: start, live timer, pause and resume, move table, add and remove items, edit start time, void
- Billing engine v1 (rounding, minimum charge, items) in the shared package
- Closing and paying a session, with cash, UPI or a split
- Counter sales
- Today's bills list and bill detail
- Admin manual adjustment line, admin reopen of a closed bill
- Idempotency and concurrency handling

**Out**
- Stock deduction (Phase 2), credit payment method (Phase 3), discounts (Phase 4), wallet and free minutes (Phase 5)

## 3. Business rules to implement

1. **Rates:** each table type has a rate per hour. Changing a rate creates a new row with an effective date. A session snapshots the rate on each segment, so later changes never affect it.
2. **Segments:** a session is a list of segments, each with a table, type, rate snapshot, start and end. Moving tables closes the current segment and opens a new one on the new table. Pausing closes the current segment and resuming opens a new one on the same table. Paused time is never billed.
3. **Duration:** the sum of segment minutes (seconds are counted, then rounded as below).
4. **Rounding (per table type setting):** step in minutes (1, 5, 10, 15 or 30), mode (round up or nearest), and a minimum charge in minutes. The rounding is applied once to the whole session total. Extra minutes created by rounding are priced at the rate of the final segment. If the total is below the minimum, bill the minimum.
5. **Table charge:** minutes in each segment times that segment's per-minute rate, in paise, rounded to the nearest paisa per segment. Document the rounding and test it.
6. **Items:** quantity times the unit price captured when the item was added. Removing an item deletes the row from the open session (it is logged in the audit log). Items cannot change on a closed bill.
7. **Payment:** payments must add up exactly to the bill total. Methods in this phase: cash, UPI. A split is allowed (for example, ₹200 cash and ₹150 UPI).
8. **Start time edits:** allowed on open sessions for admin and worker, but a reason is required and the old and new values are audit-logged. The start time cannot be in the future or after the current segment's end.
9. **Void:** admin only, with a reason. Allowed for open sessions that should never have existed. A voided session creates no bill.
10. **Manual adjustment:** admin only, one line with a signed amount and a reason, added at close. Workers cannot waive or discount.
11. **Closed bills:** read only. Admin can **reopen**, which marks the bill as reversed, reverses its payment records, and returns the session to open so it can be corrected and closed again. Later phases extend reversal to stock, credit and wallet.
12. **Bill number:** `<prefix>-<running number>`, from a database sequence, assigned at close.
13. **Business date:** set from the close time using the cut-off hour (see architecture file).
14. **One open session per table.** A database constraint enforces it.

## 4. Database changes (migration 0002 and onward)

| Table | Columns |
|---|---|
| `table_types` | `id`, `name` (Royal, Medium), `rounding_step_minutes`, `rounding_mode` ('up' or 'nearest'), `min_charge_minutes`, `is_active` |
| `table_type_rates` | `id`, `table_type_id`, `rate_per_hour_paise`, `effective_from`, `created_by` |
| `snooker_tables` | `id`, `name`, `table_type_id`, `is_active`, `sort_order` |
| `products` | `id`, `name`, `category` ('cigarette', 'cold_drink', 'water', 'other'), `unit_label`, `selling_price_paise`, `cost_price_paise`, `is_active` |
| `customers` | `id`, `name`, `phone` (nullable), `created_at`. Phone unique when present (partial unique index) |
| `sessions` | `id`, `table_id`, `customer_id` (nullable), `walk_in_name` (nullable), `status` ('open', 'paused', 'closed', 'void'), `started_at`, `ended_at`, `version`, `void_reason`, `created_by`, `closed_by` |
| `session_segments` | `id`, `session_id`, `table_id`, `table_type_id`, `rate_per_hour_paise`, `started_at`, `ended_at` (null while running) |
| `session_items` | `id`, `session_id`, `product_id`, `product_name`, `quantity`, `unit_price_paise`, `unit_cost_paise`, `added_by`, `added_at` |
| `bills` | `id`, `bill_number`, `session_id` (nullable for counter sales), `customer_id` (nullable), `customer_name`, `kind` ('session' or 'counter'), `subtotal_paise`, `adjustment_paise`, `total_paise`, `status` ('paid' or 'reversed'), `business_date`, `closed_at`, `closed_by`, `engine_version` |
| `bill_lines` | `id`, `bill_id`, `line_type` ('table', 'item', 'adjustment'), `description`, `quantity`, `unit_amount_paise`, `amount_paise`, `product_id` (nullable), `unit_cost_paise` (nullable), `meta` jsonb (minutes, rate, segment info, rounding detail) |
| `payments` | `id`, `bill_id`, `method` ('cash', 'upi'), `amount_paise`, `reference` (UPI ref, optional), `received_by`, `received_at`, `reversed_at` |
| `idempotency_keys` | `key`, `user_id`, `endpoint`, `request_hash`, `response_status`, `response_body`, `created_at` |

Constraints and indexes:
- Partial unique index on `sessions(table_id)` where status in ('open','paused')
- Partial unique index on `session_segments(session_id)` where `ended_at` is null (only one running segment)
- Check: payment amounts positive, quantities positive, totals match lines (enforced in the service and verified by a test)
- Index `bills(business_date)`, `bills(closed_at)`, `sessions(status)`

Seed data: the two table types, four tables, and your real product list (a seed script you can run on staging).

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/table-types` | any | With current rate and rounding settings |
| PUT | `/table-types/:id/settings` | admin | Rounding step, mode, minimum minutes |
| POST | `/table-types/:id/rates` | admin | New rate effective now or a future time |
| GET, POST, PATCH | `/tables` | read any, write admin | Name, type, active, order |
| GET | `/products` | any | Active only by default. Cost price hidden from workers |
| POST, PATCH | `/products` | admin | |
| GET | `/board` | any | Every table with its open session summary, running minutes, running charge, item count. Includes `serverNow` |
| POST | `/sessions` | any | Body: `tableId`, optional `customerId` or `walkInName`, optional `startedAt` (defaults to now). 409 if the table is busy |
| GET | `/sessions/:id` | any | Full detail: segments, items, current charge estimate, version |
| PATCH | `/sessions/:id/start-time` | any | New time and reason, requires `version` |
| POST | `/sessions/:id/pause` and `/resume` | any | |
| POST | `/sessions/:id/move` | any | Body: new `tableId`. New table must be free |
| POST | `/sessions/:id/items` | any | Product and quantity. Price is read by the server, never sent by the client |
| DELETE | `/sessions/:id/items/:itemId` | any | Logged |
| GET | `/sessions/:id/bill-preview` | any | Runs the billing engine without saving |
| POST | `/sessions/:id/close` | any | Requires `Idempotency-Key`, `version`, payments. Optional admin adjustment |
| POST | `/sessions/:id/void` | admin | Reason required |
| POST | `/counter-sales` | any | Items and payments in one request. Requires `Idempotency-Key` |
| GET | `/bills` | any | Filter by business date, kind, customer. Defaults to today's business date for workers (workers cannot browse older dates in this phase) |
| GET | `/bills/:id` | any | Lines and payments |
| POST | `/bills/:id/reopen` | admin | Reason required |
| GET, POST | `/customers`, `/customers/search` | any | Minimal create and name or phone search |

Rules for workers: cost price is never returned to workers. Workers see only the current business date's bills.

## 6. Frontend

**Worker and admin**
- **Table board (home):** four cards in a grid. Free tables show a Start button. Running tables show the customer, a live timer, the running table charge and the item total. A paused table is clearly marked. Polls every 10 to 15 seconds. Timers tick locally from `serverNow`.
- **Start session:** choose customer by quick search or type a walk-in name. Optional start time correction.
- **Session screen:** timer, segments summary, item grid with large buttons for quick add, quantity control, list of added items with remove, pause or resume, move table, edit start time (with reason), and a Close button.
- **Close and pay:** shows the full bill preview (table line, item lines, total), payment entry for cash and UPI with split support and a remaining-amount display, and a confirm button that is disabled while the request is in flight (double tap safe).
- **Counter sale:** product grid, cart, payment.
- **Today's bills:** list with totals, tap for detail.
- Admin extras: reopen bill, void session, adjustment line.

**Admin only**
- **Prices:** table types with rate, rounding step, mode, minimum minutes, and rate history
- **Tables:** rename, activate or deactivate
- **Products:** add, edit price, deactivate, with cost price

Live preview in the UI: use the shared billing engine so the running charge matches the final bill. The server result is always the one saved.

## 7. Billing engine v1 (packages/billing-engine)

Design it as a pipeline of steps so later phases insert steps without rewriting:

1. Normalise segments (drop paused gaps, clip to now or end time)
2. Total minutes and rounding
3. Table charge per segment
4. Item lines
5. Adjustment
6. Totals

Output: list of bill lines with metadata, subtotal, total, and an `engineVersion`. Keep it pure: no database, no clock (time is passed in).

Test case table (write these before writing the engine):

| Case | Expected |
|---|---|
| 60 min, step 15, up, rate ₹300/h | ₹300 |
| 61 min, step 15, up | 75 min billed, ₹375 |
| 61 min, step 15, nearest | 60 min billed, ₹300 |
| 10 min, minimum 30 min | 30 min billed |
| 95 min, step 15 | 105 min billed |
| 1 min, step 1 | 1 min, rate/60 in paise rounded correctly |
| Paused 20 min in a 90 min stay | 70 min billed |
| Move from Medium to Royal after 40 min | Two segments at two rates, rounding extra on the last segment |
| Session crossing midnight | Correct minutes, business date from close time |
| Rate changed during the day | Old session keeps old rate snapshot |
| Items only, no table time (counter sale) | Items total only |
| Zero minutes | Table line is zero or minimum charge per setting, decide and test |
| Adjustment negative larger than total | Rejected |

## 8. Task checklist

### Milestone 1.1: Masters
- [ ] Migrations for table types, rates, tables, products, customers
- [ ] Seed script with your real data
- [ ] Endpoints and screens for Prices, Tables, Products (admin)
- [ ] Workers do not receive cost price

### Milestone 1.2: Billing engine
- [ ] Write the test case table as Vitest tests (failing)
- [ ] Implement the pipeline until all pass
- [ ] Property-style tests: total always equals sum of lines, never negative, moving rounding step never lowers the bill
- [ ] Export from the package and import in API and web

### Milestone 1.3: Sessions
- [ ] Migrations for sessions, segments, items
- [ ] Start, pause, resume, move, start-time edit, items add and remove, void
- [ ] Constraints (one open session per table, one running segment)
- [ ] Audit log on every change
- [ ] Table board endpoint and screen with polling and live timer
- [ ] Session screen

### Milestone 1.4: Close, pay, counter sale
- [ ] Idempotency middleware and table
- [ ] Bill preview endpoint
- [ ] Close in one transaction (lock session, run engine, insert bill, lines, payments, update session, audit)
- [ ] Payment validation (sum must equal total)
- [ ] Counter sale endpoint
- [ ] Bill number sequence and business date logic
- [ ] Close and pay screen, counter sale screen, today's bills screen
- [ ] Admin reopen and adjustment

### Milestone 1.5: Hardening
- [ ] Concurrency tests (two requests closing the same session, two workers adding items at once)
- [ ] Timer check on a phone with the wrong device clock (timer must still be right)
- [ ] Mobile pass on every screen
- [ ] Seed staging with the real price list and run the acceptance script

## 9. Tests required

- Billing engine unit tests (table above)
- API integration:
  - Start on a busy table returns 409
  - Closing twice with the same `Idempotency-Key` returns the same bill and creates one bill
  - Closing a session already closed returns 409
  - Payments that do not match the total are rejected
  - Changing a rate does not change a closed bill
  - Worker cannot call admin endpoints and never sees cost price
  - Reopen reverses payments and the session can be closed again with a new bill
  - Moving tables splits segments and bills at both rates
- Concurrency: parallel adds of items on one session produce all rows, parallel closes produce one bill
- End to end: start, add items, pause, resume, close with split payment, view in today's bills. Counter sale

## 10. Acceptance criteria

- [ ] A session on a Royal table closed after 95 minutes bills the correct amount for the saved rounding setting
- [ ] Changing tomorrow's rate leaves today's closed bills unchanged
- [ ] A worker cannot open Prices, Tables or Products edit screens, even by URL, and the API refuses the calls
- [ ] Double tapping Pay creates exactly one bill
- [ ] Every change to a session shows in the audit log with the user's name
- [ ] The timer is correct on a phone with its clock set wrong
- [ ] You can run one full real day alongside Excel and the daily totals match
- [ ] Counter sale works with no table session

## 11. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.2.0`. Suggested pilot: start using it in parallel with Excel on a quiet day after acceptance.

## 12. Risks and notes

| Risk | Note |
|---|---|
| Rounding disputes | Show the rounding detail on the bill line meta so staff can explain it. Decide the setting with the owner before building |
| Worker adds wrong item | Removal is allowed and logged. Do not allow removal on closed bills |
| Phase is large | Treat the milestones as separate small deployments to staging |
| Cost price exposure | Never include cost fields in worker responses. Cover with a test |
