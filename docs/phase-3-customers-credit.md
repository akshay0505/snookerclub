# Phase 3: Customers and Credit (Pay Later)

**Release:** v0.4
**Estimate:** 3 to 4 working days
**Depends on:** Phase 2 accepted (Phase 1 is the true dependency, Phase 2 is recommended first)
**Needs from you:** list of customers who owe money and the amount each owes

## 1. Goal

Players who play now and pay later are tracked reliably. The club can see who owes what, block new credit beyond a limit, and settle part or all of the amount from one place. After this phase the system can replace Excel in daily use, so this is the **recommended pilot point**.

## 2. Scope

**In**
- Full customer records (name, phone, notes, credit limit)
- Credit ledger (charges and payments)
- Credit as a payment method when closing a bill or making a counter sale
- Credit limit checks
- Customer list sorted by amount due, customer detail page with ledger
- Settlement (partial or full) with cash or UPI
- Opening balances imported from your Excel
- Admin adjustments and write-offs with a reason

**Out**
- Reminders by SMS or WhatsApp
- Interest or late fees
- Allocating a payment to specific old bills (balance only in v1)

## 3. Business rules to implement

1. **Ledger:** `credit_ledger` is append-only. Balance owed = sum of `charge` and `opening` entries minus sum of `payment`, `writeoff` and `reversal` entries. Show the balance as a positive "amount due".
2. **Entry types:** `opening` (imported balance), `charge` (bill paid on credit), `payment` (settlement), `adjustment` (admin, signed, with reason), `writeoff` (admin, reduces due), `reversal` (created when a credit bill is reopened).
3. **Credit as a payment method:** a bill can be paid partly or wholly on credit. Credit requires a **registered customer** (a walk-in name alone is not allowed). The credit amount is recorded as a `charge` entry linked to the bill.
4. **Credit limit:** optional per customer. If `due + new credit amount > limit`, the request is refused with 422. Admin can raise the limit. Workers cannot override. A limit of null means unlimited.
5. **Settlement:** a payment entry with method cash or UPI and an amount between 1 paisa and the current due. Overpayment is refused in v1 (use wallet recharge in Phase 5 for advance money). Partial payments are allowed.
6. **Settlements in the day-end report:** cash and UPI settlements count as money received on that business date. Keep the method and the business date on each payment entry so Phase 6 can include them.
7. **Phone number:** optional, unique when present. Search matches name or phone. Provide a clear warning for possible duplicates (same phone or very similar name) when creating.
8. **Deactivate, do not delete:** customers with any history cannot be deleted. They can be marked inactive and hidden from search.
9. **Reopen:** reopening a closed bill that had a credit portion writes a `reversal` entry for that amount. Closing it again writes a fresh `charge`.
10. **Who can do what:** workers can view balances, take settlements and create customers. Only admin can change a credit limit, add adjustments and write-offs, and see the full audit of adjustments.

## 4. Database changes

| Change | Detail |
|---|---|
| `customers` add columns | `credit_limit_paise` (nullable), `notes`, `is_active` bool default true |
| `credit_ledger` | `id`, `customer_id`, `entry_type`, `amount_paise` (always positive, the type defines the direction), `bill_id` (nullable), `method` ('cash' or 'upi', for payments), `reference`, `reason`, `business_date`, `created_by`, `created_at` |
| `payments.method` | allow `'credit'` (amount recorded on the payment row for the bill, matching the ledger charge) |

Indexes: `credit_ledger(customer_id, created_at)`, `credit_ledger(business_date)`. A view `customer_balance` returns the amount due per customer.

Opening balance import: a one-time script or admin screen that creates `opening` entries from a CSV (customer name, phone, amount).

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/customers` | any | Search, filter "has dues", sort by amount due descending. Includes amount due |
| POST | `/customers` | any | Name, phone. Returns duplicate warnings |
| GET | `/customers/:id` | any | Profile, amount due, credit limit (worker sees limit but cannot change it) |
| PATCH | `/customers/:id` | admin for limit and active, any for name and phone and notes | |
| GET | `/customers/:id/ledger` | any | Paginated entries with running balance |
| POST | `/customers/:id/settlements` | any | `Idempotency-Key`. Amount, method, reference |
| POST | `/customers/:id/adjustments` | admin | Signed amount and reason |
| POST | `/customers/:id/writeoffs` | admin | Amount and reason |
| POST | `/customers/import-opening` | admin | CSV upload, with a dry run option |
| GET | `/credit/summary` | any | Total due, number of customers with dues, top debtors |

Changes to existing endpoints:
- `POST /sessions/:id/close` and `POST /counter-sales` accept payment method `credit`, validate the customer and limit, and write the ledger charge in the same transaction.
- `POST /bills/:id/reopen` writes the reversal.

## 6. Frontend

- **Customers list:** search box, "owes money" filter, sorted by amount due, each row shows name, phone, due amount
- **Customer detail:** balance at the top, credit limit, ledger table with running balance, big **Settle** button, add note
- **Settle dialog:** amount (quick buttons "Full due" and "Half"), method (cash, UPI), reference, confirm
- **Start session and counter sale:** customer picker supports quick add. A "Credit" option in the payment step only appears when a registered customer is selected and shows the customer's current due and limit
- **Close and pay:** payment split now supports credit with a clear remaining-limit message
- **Admin:** change credit limit, add adjustment, write-off, import opening balances
- **Home widget (admin and worker):** total pending credit and top five debtors

## 7. Task checklist

### Milestone 3.1: Data and rules
- [ ] Migrations, view and indexes
- [ ] Credit service: charge, settlement, adjustment, write-off, reversal, balance
- [ ] Credit limit enforcement
- [ ] Duplicate detection warnings on customer create

### Milestone 3.2: Wire into billing
- [ ] Allow credit payments on close and counter sales
- [ ] Transaction safety: lock the customer row while checking the limit and writing the charge
- [ ] Reversal on reopen

### Milestone 3.3: Screens
- [ ] Customers list and detail with ledger
- [ ] Settle dialog
- [ ] Credit option in the pay step
- [ ] Admin tools and opening balance import (dry run first)
- [ ] Home widget

### Milestone 3.4: Pilot readiness
- [ ] Import real opening balances on staging and compare totals with Excel
- [ ] Run the acceptance script with your worker
- [ ] Prepare the pilot plan (see Phase 7 for the parallel run steps)

## 8. Tests required

- Unit: balance calculation for every entry type
- API integration:
  - Credit payment without a registered customer is rejected
  - Credit beyond the limit is rejected, within the limit is accepted
  - Two simultaneous credit bills for the same customer cannot jointly exceed the limit
  - Settlement reduces the due, overpayment is rejected
  - Reopening a credit bill reverses the charge, closing again charges again
  - Duplicate settlement with the same idempotency key records once
  - Worker cannot change a limit, add an adjustment or write off
  - Import dry run reports problems without writing, real run writes opening entries
- Invariant test: balance equals the manual sum over the ledger after random operations

## 9. Acceptance criteria

- [ ] A customer's amount due matches the sum of their credit bills minus settlements
- [ ] The customer list sorted by amount due matches your Excel for the imported balances
- [ ] Credit cannot be used for a walk-in without a customer record
- [ ] A customer at their limit cannot take more credit, and the message says why
- [ ] Settling part of a balance leaves the correct remainder and the settlement shows on the ledger with method and who took it
- [ ] Reopening and re-closing a credit bill leaves the balance correct
- [ ] Workers can view and settle but cannot change limits or write off

## 10. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.4.0`. This is the recommended point to begin the parallel run with Excel.

## 11. Risks and notes

| Risk | Note |
|---|---|
| Duplicate customers | Warn on creation, allow admin to deactivate duplicates. Merging is a later enhancement |
| Cash taken for settlement not handed over | Settlements appear in the day-end report in Phase 6, where cash is reconciled |
| Disputes about old balances | The ledger shows every entry with date, bill and who recorded it. Keep the opening import file as evidence |
| Limits ignored by staff | Enforced by the API, workers cannot override |
