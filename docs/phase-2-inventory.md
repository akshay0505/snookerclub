# Phase 2: Inventory

**Release:** v0.3
**Estimate:** 4 to 5 working days
**Depends on:** Phase 1 accepted
**Needs from you:** current stock count for every product, box size for each product, latest box cost

## 1. Goal

Know exactly what is on the shelf. Products are bought in boxes and sold as single units. Every sale reduces stock automatically, and the owner gets low-stock alerts and a clear history of every change.

## 2. Scope

**In**
- Box size per product and low-stock level
- Stock purchase entry in boxes
- Stock ledger (append-only movements) and current stock
- Automatic deduction on sale, reversal on removal, void and reopen
- Opening stock and manual adjustments with a reason
- Stock screens and low-stock list (admin)
- Worker sees a simple "available" count while selling

**Out**
- Suppliers, purchase orders, supplier payments
- Weighted average costing (see notes)
- Stock transfers between locations

## 3. Business rules to implement

1. **Units:** stock is always stored in selling units (a single cigarette, a bottle). A purchase of N boxes adds `N × units_per_box` units.
2. **Ledger:** current stock equals the sum of all movements for a product. Movement reasons: `opening`, `purchase`, `sale`, `sale_reversal`, `adjustment`.
3. **When stock drops:**
   - When an item is added to a session (so the shelf count stays real-time)
   - When a counter sale is created
4. **When stock comes back:** when an item is removed from an open session, when a session is voided, and when a closed bill is reopened.
5. **Negative stock:** allowed with a visible warning by default. A club setting `allow_negative_stock` (default true) lets admin block sales that would go below zero. When blocked, the API returns 422 with the available quantity.
6. **Opening stock:** on the first day, the admin enters counted units per product. This is recorded as an `opening` movement. Sales made before Phase 2 was released have no movements and are not backfilled.
7. **Adjustments:** admin only. Positive or negative, a reason is required (damage, theft, count correction, free sample). Each adjustment is audit-logged.
8. **Cost price:** when a purchase is recorded, the product's `cost_price_paise` (per unit) is updated to `cost_per_box ÷ units_per_box`, rounded to the nearest paisa. Sales continue to snapshot the cost in effect at the time of sale. Weighted average cost is a later option.
9. **Low stock:** a product is low when current stock is at or below its `low_stock_level`.
10. **Product with units_per_box = 1** (for example a bottle bought one at a time) must work with no special case.

## 4. Database changes

| Change | Detail |
|---|---|
| `products` add columns | `units_per_box` int default 1, check > 0. `low_stock_level` int default 0. `track_stock` bool default true (so services like "table time" or special items can opt out) |
| `stock_purchases` | `id`, `product_id`, `purchased_on`, `boxes`, `units_per_box_at_purchase`, `cost_per_box_paise`, `total_units`, `supplier_note`, `created_by`, `created_at` |
| `stock_movements` | `id`, `product_id`, `quantity_delta` (signed units), `reason`, `ref_type` ('session_item', 'bill', 'purchase', 'adjustment'), `ref_id`, `note`, `created_by`, `created_at` |
| `club_settings` add | `allow_negative_stock` bool default true |

Indexes: `stock_movements(product_id, created_at)`, `stock_movements(ref_type, ref_id)`.

A database view `product_stock` returns the sum per product. If it becomes slow, add a cached count column updated in the same transaction, but start with the sum.

Backfill migration: none. Opening stock is entered by the admin in the UI so it reflects a real count.

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/inventory` | admin | Every product with current stock, low flag, last purchase |
| GET | `/inventory/low-stock` | admin | Low and negative stock products |
| GET | `/products` | any | Adds `availableQuantity` (workers see this, not cost or low level) |
| PATCH | `/products/:id` | admin | Now also `unitsPerBox`, `lowStockLevel`, `trackStock` |
| POST | `/stock/purchases` | admin | Requires `Idempotency-Key`. Product, boxes, cost per box, date, note |
| GET | `/stock/purchases` | admin | History, filter by product and date |
| POST | `/stock/opening` | admin | Bulk opening counts (one-time per product, refuse if movements already exist unless forced with a reason) |
| POST | `/stock/adjustments` | admin | Product, signed quantity, reason |
| GET | `/stock/movements` | admin | Per product history, paginated |
| PATCH | `/settings` | admin | Adds `allowNegativeStock` |

Existing endpoints that now touch stock (all in the same transaction as their main work):
- `POST /sessions/:id/items` writes a `sale` movement
- `DELETE /sessions/:id/items/:itemId` writes a `sale_reversal`
- `POST /counter-sales` writes `sale` movements
- `POST /sessions/:id/void` and `POST /bills/:id/reopen` write `sale_reversal` movements

## 6. Frontend

**Admin**
- **Inventory:** table of products with current stock, low-stock highlight, last purchase date, quick actions (Purchase, Adjust, History)
- **Purchase entry:** product, number of boxes, cost per box, date, note. Shows the resulting units before saving ("5 boxes × 20 = 100 units")
- **Opening stock:** a one-time table to type counts per product
- **Adjustment:** product, plus or minus, reason
- **Stock history:** per product list of movements with who and when
- **Low-stock banner** on the admin home

**Worker**
- Item buttons show "available" count and a warning badge when low or out. Selling is still allowed unless admin switched on blocking

## 7. Task checklist

### Milestone 2.1: Data and rules
- [ ] Migrations for the new columns, tables and the `product_stock` view
- [ ] Product update endpoint with box size and low level
- [ ] Stock service: purchase, opening, adjustment, movement query
- [ ] Setting for negative stock

### Milestone 2.2: Wire into sales
- [ ] Deduct on session item add, reverse on remove
- [ ] Deduct on counter sale
- [ ] Reverse on void and reopen
- [ ] Block mode when `allow_negative_stock` is false (422 with available quantity)
- [ ] Make sure all of these run in the same transaction as the sale

### Milestone 2.3: Screens
- [ ] Inventory list, purchase entry, opening stock, adjustment, history
- [ ] Low-stock banner and list
- [ ] Worker item buttons show availability

### Milestone 2.4: Checks
- [ ] Reconciliation test: stock equals opening plus purchases minus sales plus reversals plus adjustments
- [ ] Count a few real products on the shelf against the system after a day of use
- [ ] Mobile pass

## 8. Tests required

- Unit: boxes × units conversion, cost per unit rounding
- API integration:
  - A purchase of 5 boxes of 20 adds exactly 100 units
  - Adding then removing an item leaves stock unchanged
  - A counter sale of 3 reduces stock by 3
  - Voiding a session restores its items' stock
  - Reopening a closed bill restores stock, and closing again deducts again
  - Blocking mode rejects a sale beyond stock with 422
  - Worker cannot purchase, adjust or view cost, and cannot call the inventory list
  - Repeating a purchase with the same idempotency key adds stock once
- Concurrency: ten parallel item adds produce ten movements and the correct total
- Invariant test: for random sequences of operations, the view's stock equals the manual sum of movements

## 9. Acceptance criteria

- [ ] Entering a purchase of boxes increases stock by boxes × units per box
- [ ] Every item added to a session or sold at the counter reduces stock immediately
- [ ] Removing an item or voiding a session returns the stock
- [ ] After a day of real use, the system count matches a physical count for at least five products, or the differences are explained by logged adjustments
- [ ] The low-stock list shows products at or below their level
- [ ] A worker cannot see cost prices, purchase history or adjustments
- [ ] Every adjustment has a reason and appears in the audit log

## 10. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Before production: enter opening stock on the day you release, after a physical count, and note the time. Tag `v0.3.0`.

## 11. Risks and notes

| Risk | Note |
|---|---|
| Counts drift because staff sell items without entering them | Negative or surprising stock is a signal. Review weekly, adjust with reasons |
| Opening count mistakes | Make the opening screen show the typed value and the previous system value before saving |
| Cost accuracy | Last-purchase cost is simple. If prices change often, weighted average can be added later as a new migration and service change |
| Stock on a closed bill that is later edited | Reopen reverses stock first, then the corrected bill deducts again |
