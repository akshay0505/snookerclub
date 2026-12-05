# Phase 5: Membership and Wallet

**Release:** v0.6
**Estimate:** 6 to 8 working days
**Depends on:** Phase 1 (engine and payments), Phase 3 (customers and customer rows are used for wallets), Phase 4 recommended first (discount interaction is defined)
**Needs from you:** the plans you want to sell, and your decisions on expiry

## 1. Goal

A registered player can recharge in bulk and receive free minutes. Free minutes depend on the table type and the recharge amount. When the player plays, free minutes are used first, then wallet balance, then cash, UPI or credit for the remainder. Every rupee and minute is traceable.

## 2. Scope

**In**
- Membership plan management (admin)
- Recharge flow (cash or UPI) that adds wallet balance and a free-minute lot
- Wallet ledger and free-minute lots with expiry and table-type restrictions
- Engine step to consume free minutes, then wallet
- Wallet payment for table time and items
- Customer wallet view and history
- Admin adjustments and refunds
- Liability figures for the dashboard

**Out**
- Cash refunds to the customer through the app (record as an admin adjustment and handle cash manually)
- Transferring a wallet between customers
- Gifting or promotional campaigns

## 3. Business rules to implement

1. **Plans (admin):** each plan has a name, recharge amount, bonus free minutes, applicable table type (or any table), and validity in days for the free minutes (empty means no expiry). Examples: ₹1,000 gives 30 free minutes on Medium. ₹2,000 gives 90 on Royal. ₹5,000 gives 5 hours on any table. Admin can also allow a custom recharge amount with no bonus.
2. **What a recharge does:** it records a payment (cash or UPI) as a recharge bill, adds the paid amount to the wallet balance, and creates a free-minute lot with the plan's bonus minutes, table type and expiry date.
3. **Wallet balance** does not expire by default. It is money the customer paid. It can pay for table time and items on any table.
4. **Free-minute lots:** each lot has minutes granted, minutes remaining, table type (or any), and an expiry timestamp. Consumption uses the lot that expires first, then the oldest.
5. **Consumption order when a session is billed:**
   1. Round the whole session total (Phase 1 rule)
   2. Use free minutes from matching lots (table type match, not expired)
   3. Price the remaining minutes (with discounts from Phase 4, applied to paid minutes only)
   4. Add items
   5. Pay from wallet balance (up to the balance)
   6. Remainder by cash, UPI or credit, as the staff choose
6. **Free minutes are applied per segment:** minutes on a Royal segment can only use Royal or "any table" lots.
7. **Wallet use is optional per bill:** at payment time staff can choose how much to take from the wallet, defaulting to the maximum. It can never exceed the balance, and the wallet can never go negative.
8. **Registered customers only:** walk-ins cannot hold or use a wallet.
9. **Concurrency:** closing a bill locks the customer's wallet rows. Two bills closing at once cannot both spend the same balance or the same minutes.
10. **Reversal on reopen:** reopening a bill reverses the wallet spend and restores the exact free minutes to the exact lots they came from, if they have not expired. If a lot has expired in the meantime, the minutes are restored and immediately marked expired, and admin sees a note.
11. **Expiry:** evaluated lazily by comparing expiry to the time of use. A nightly job (inside the API process or a scheduled container task) writes `expiry` entries so ledgers and reports show it clearly.
12. **Edits:** a plan can be edited or deactivated. Existing lots keep their own copy of the terms.
13. **Admin adjustments:** admin can add or remove wallet balance or minutes with a reason (audit-logged).
14. **Open points from the earlier plan, with the defaults used here:**
    - Rounding is applied before free minutes are used
    - Discounts apply to paid minutes only
    - If free minutes run out mid-session, the rest is charged from the wallet automatically (staff can reduce the wallet portion at payment)
    - Free minutes expire with the plan validity. Wallet cash does not
    - The wallet can pay for items

## 4. Database changes

| Table | Columns |
|---|---|
| `membership_plans` | `id`, `name`, `recharge_amount_paise`, `bonus_minutes`, `table_type_id` (nullable = any), `validity_days` (nullable), `is_active`, `created_by`, `created_at` |
| `wallet_transactions` | `id`, `customer_id`, `type` ('recharge', 'spend', 'spend_reversal', 'adjustment', 'refund'), `amount_paise` (always positive, type defines direction), `bill_id` (nullable), `plan_id` (nullable), `reason`, `business_date`, `created_by`, `created_at` |
| `free_minute_lots` | `id`, `customer_id`, `plan_id` (nullable), `table_type_id` (nullable), `minutes_granted`, `minutes_remaining`, `expires_at` (nullable), `source` ('recharge' or 'adjustment'), `created_at` |
| `free_minute_usages` | `id`, `lot_id`, `bill_id`, `minutes_used`, `restored_at` (nullable), `created_at` |
| `bills` | new `kind` value `'recharge'` |
| `bill_lines` | new `line_type` values `'free_minutes'`, `'recharge'` |
| `payments.method` | allow `'wallet'` |

Views: `customer_wallet_balance`, `customer_free_minutes` (remaining per table type, not expired).

Indexes: `free_minute_lots(customer_id, expires_at)`, `wallet_transactions(customer_id, created_at)`, `free_minute_usages(bill_id)`.

Check constraints: `minutes_remaining` between 0 and `minutes_granted`. A trigger or service check that wallet balance never goes negative.

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/membership-plans` | any (inactive hidden for workers) | |
| POST, PATCH | `/membership-plans` | admin | |
| POST | `/customers/:id/recharge` | any | `Idempotency-Key`. Plan id or custom amount, payment method. Creates a recharge bill |
| GET | `/customers/:id/wallet` | any | Balance, free minutes by table type and expiry, history |
| POST | `/customers/:id/wallet/adjustments` | admin | Money or minutes, signed, reason |
| GET | `/sessions/:id/bill-preview` | any | Shows free-minute and wallet lines, remaining to pay |
| POST | `/sessions/:id/close` | any | Payments now accept `wallet` |
| POST | `/counter-sales` | any | Payments now accept `wallet` |
| GET | `/wallets/summary` | admin | Total wallet liability, total outstanding free minutes, expiring in 7 days |

## 6. Frontend

- **Customer detail:** a Wallet section with balance, free minutes by table type with expiry dates, and **Recharge**
- **Recharge dialog:** pick a plan (cards showing amount and bonus) or custom amount, choose cash or UPI, confirm. Show exactly what the customer will receive
- **Bill preview and pay step:** free minutes line, wallet line (slider or amount field with "use maximum"), remaining amount and payment methods for the rest
- **Board:** a small member badge when the customer has free minutes or wallet money
- **Admin:** plans page (create, edit, deactivate), wallet adjustments, wallet liability widget on the dashboard (Phase 6 will use it)

## 7. Engine changes

Add two steps and keep the earlier ones intact:

1. `freeMinutes` after rounding: allocate minutes per segment from matching lots and output a `free_minutes` line with zero cost and meta describing lots used
2. `walletApplication` at the end: given a chosen wallet amount, output the wallet payment plan

The engine receives lots and balance as plain input data and returns a **plan** (which lots to decrement and by how much). The service layer applies the plan inside the transaction after locking the rows. The engine never touches the database.

Test case table:

| Case | Expected |
|---|---|
| 45 min session, 60 free minutes available | 0 charge, 15 minutes remain in the lot |
| 90 min session, 30 free minutes | 60 minutes charged at rate |
| Medium lot used on a Royal segment | Not allowed, charged at Royal rate |
| Any-table lot used on both | Consumed across both segments in order |
| Two lots, different expiry | Earlier expiry used first |
| Lot expired an hour ago | Not used |
| Rounding up then free minutes | Round first, then deduct |
| Discount with free minutes | Discount only on paid minutes |
| Wallet smaller than amount due | Remainder to cash, UPI or credit |
| Wallet larger than amount due | Only amount due spent |
| Wallet use chosen lower than maximum | Chosen amount used |
| Reopen after expiry | Minutes restored then expired |
| Two sessions closing at once | One succeeds in using the lot, the other sees reduced balance, never negative |

## 8. Task checklist

### Milestone 5.1: Plans and recharge
- [ ] Migrations
- [ ] Plan CRUD (admin) and screens
- [ ] Recharge flow (payment, wallet entry, lot creation) in one transaction
- [ ] Wallet and free-minute views

### Milestone 5.2: Engine
- [ ] Write the test table first
- [ ] Free minute allocation by table type, expiry and segment
- [ ] Wallet application plan
- [ ] Regression: all earlier engine tests still pass

### Milestone 5.3: Billing integration
- [ ] Row locking for the customer's wallet and lots on close
- [ ] Apply plan to lots, usages and wallet transactions
- [ ] Wallet as a payment method on close and counter sale
- [ ] Reopen reversal that restores exact lots

### Milestone 5.4: Expiry and admin
- [ ] Lazy expiry in queries
- [ ] Nightly expiry entries job (and a way to run it manually)
- [ ] Admin adjustments and liability summary

### Milestone 5.5: Screens and checks
- [ ] Recharge dialog, wallet panel, pay step changes, board badge
- [ ] Walk through a full real scenario on staging: recharge, play with free minutes running out, pay the rest from wallet and cash
- [ ] Reconciliation test over many random operations (wallet and minutes never negative, ledgers sum correctly)

## 9. Tests required

- Engine tests above
- API integration:
  - A recharge adds exactly the paid amount to the wallet and creates the right lot
  - Wallet cannot be overspent, even with parallel closes
  - Free minutes of one table type cannot be used on another
  - Reopen restores the right lot and balance
  - Worker cannot create plans or adjustments, can recharge and view wallets
  - Duplicate recharge with the same idempotency key records once
  - Walk-in cannot use a wallet
- Invariants after random operations: balances never negative, minutes remaining within bounds, sum of ledger equals the balance, usages sum equals minutes consumed

## 10. Acceptance criteria

- [ ] Recharging ₹1,000 on the Medium plan gives ₹1,000 wallet money and 30 free Medium minutes
- [ ] A 45-minute Medium session uses 30 free minutes, then bills 15 minutes from the wallet
- [ ] A Medium-only lot is not used on a Royal table
- [ ] Expired free minutes are never used and show as expired in the history
- [ ] Wallet balance never goes negative
- [ ] Two sessions closing at the same moment cannot spend the same minutes or balance
- [ ] Every recharge, use, reversal and adjustment appears in the customer's history with date, bill and user
- [ ] Reopening and re-closing a bill leaves the wallet and minutes correct

## 11. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Before production, confirm your plan list and expiry choices with the owner. Tag `v0.6.0`.

## 12. Risks and notes

| Risk | Note |
|---|---|
| This is the most complex phase | Build the engine and its tests first. Add the screens after the numbers are right |
| Customers dispute free minute balances | Show lots, expiry and usage per bill in the customer view |
| Wallet money is a liability | The dashboard in Phase 6 reports total outstanding wallet money. Treat it like owed service |
| Plans change | Existing lots keep their original terms |
| Fraud by workers | Adjustments and refunds are admin only, with reasons, all audit-logged |
