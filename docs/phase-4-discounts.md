# Phase 4: Discounts

**Release:** v0.5
**Estimate:** 4 to 5 working days
**Depends on:** Phase 1 (billing engine). Can be built before or after Phases 2 and 3
**Needs from you:** the offers you currently run, with days, times, tables and amounts

## 1. Goal

Admin creates discount rules by table and time (for example, "weekdays 11 am to 3 pm, 20% off Medium tables"). The billing engine applies the best matching rule automatically when a session is billed, and the bill shows the discount as its own line.

## 2. Scope

**In**
- Discount rule management (admin)
- Discount step inside the billing engine (overlap calculation)
- Live preview on the session screen and the bill
- A "simulate a session" tool for admin to test a rule
- Rule snapshot stored on the bill line

**Out**
- Customer-specific coupons and codes
- Stacking several discounts
- Discounts on items (table time only in v1)

## 3. Business rules to implement

1. **Rule fields:** name, applies to (all tables, one table type, or one specific table), days of week, start time and end time (club local time), valid-from and valid-to dates (optional), active flag, and a type with a value.
2. **Types:**
   - `percent`: percentage off the table charge for the overlapping minutes
   - `flat`: a fixed amount off, applied once per session when the session overlaps the rule's window by at least one chargeable minute, and never more than the table charge
   - `rate_override`: the table's hourly rate during the window is replaced by a lower hourly rate (for example, ₹150 per hour instead of ₹200)
3. **Time window:** evaluated in the club time zone. A window may cross midnight (for example 22:00 to 02:00): treat it as two windows over two days, using the day the window starts for the day-of-week match.
4. **Overlap only:** only the minutes of the session that fall inside the window get the discount. A session crossing the window edge gets the discount for the overlapping part.
5. **Chargeable minutes only:** the discount applies to the minutes the customer pays for. Minutes covered by free membership time (Phase 5) get no discount. Rounding extra minutes (added by rounding up) are priced at the final segment's rate and are discounted only if they fall inside the window.
6. **Best discount only:** if several rules match, compute each rule's saving and apply only the largest. Ties are broken by the earlier created rule. Record which rules were considered in the line metadata.
7. **Segments:** the overlap is computed per segment, using that segment's table, type and rate.
8. **Rule changes never alter old bills:** the matched rule's full definition and the computed overlap minutes are stored in the bill line's `meta`.
9. **Display:** the discount is a separate negative line on the bill ("Happy Hour 20%: 30 min, −₹30").
10. **Interaction with admin adjustment:** the manual admin adjustment (Phase 1) applies after discounts.
11. **Validation:** start time must differ from end time. Percent between 1 and 100. Flat and rate override must be positive. A rate override must be lower than the table's current rate (warn, do not block, since rates may change).

## 4. Database changes

| Table | Columns |
|---|---|
| `discounts` | `id`, `name`, `type` ('percent', 'flat', 'rate_override'), `percent_basis_points` (for percent, so 20% = 2000), `flat_amount_paise`, `override_rate_per_hour_paise`, `scope` ('all', 'table_type', 'table'), `table_type_id` (nullable), `table_id` (nullable), `days_of_week` smallint[] (0 to 6), `start_time`, `end_time`, `valid_from` (date, nullable), `valid_to` (date, nullable), `is_active`, `created_by`, `created_at`, `updated_at` |
| `bill_lines` | no schema change. New `line_type` value `'discount'`. Its `meta` holds rule snapshot and minutes |

Constraints: check that the matching `table_type_id` or `table_id` is present for the chosen scope.

Rules are edited in place for convenience, but every edit is audit-logged with before and after values. Past bills keep their own snapshot.

## 5. API

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/discounts` | admin | All rules with status (active, scheduled, expired) |
| POST | `/discounts` | admin | Create |
| PATCH | `/discounts/:id` | admin | Edit |
| POST | `/discounts/:id/toggle` | admin | Activate or deactivate |
| POST | `/discounts/simulate` | admin | Body: table, start, end, optional pauses. Returns the engine's bill lines with and without the discount |
| GET | `/sessions/:id/bill-preview` | any | Now includes discount lines |
| GET | `/discounts/active-now` | any | Rules that currently apply, shown on the board as an "offer running" tag (name only, no values for workers is acceptable, decide) |

Workers cannot read or change rule definitions. If you want workers to see the rule name only, expose just the name.

## 6. Frontend

**Admin**
- **Discounts list:** name, scope, days, time window, type and value, status chip (active, scheduled, expired). Toggle switch
- **Rule form:** name, scope selector, day-of-week chips, time pickers, type and value fields, validity dates, active toggle. A plain sentence summary updates as you type ("Mon to Fri, 11:00 to 15:00, Medium tables, 20% off")
- **Simulator:** choose table, start and end, see the bill with and without the discount, line by line

**Worker and admin**
- Board tag when an offer is running on a table
- Bill preview and final bill show the discount line

## 7. Engine design

Add a `discounts` step after table charges and before items totals:

1. Convert each segment to club-local time intervals
2. For each active rule, intersect the rule window (expanded across the segment's dates and days) with each segment
3. Compute the saving for each rule using its type
4. Choose the best rule, create the discount line and store the meta
5. Keep the step optional: with no rules, output is identical to Phase 1

Time handling needs special care. Use a date library with proper time zone support and test India time (no daylight saving) and also a time zone with daylight saving to protect the code from silent assumptions.

Test case table (write before the code):

| Case | Expected |
|---|---|
| Session fully inside window, 20% | 20% of the whole table charge |
| Session starts before the window and ends inside | Only overlapping minutes discounted |
| Session spans the whole window and beyond | Only window minutes discounted |
| Session outside the window | No discount line |
| Wrong day of week | No discount |
| Window crosses midnight, session at 23:30 to 01:00 | Both parts counted using the correct day rule |
| Two rules match | Larger saving applied, one line only |
| Flat discount larger than table charge | Capped at the table charge |
| Rate override | Overlap minutes priced at the override rate |
| Table move across rule scopes | Each segment matched against its own table and type |
| Rounding adds minutes outside the window | Extra minutes at the last segment's rate, discounted only if inside the window |
| Rule valid-to date passed | Ignored |
| Inactive rule | Ignored |
| Rule changed after billing | Old bill unchanged |

## 8. Task checklist

### Milestone 4.1: Rules and storage
- [ ] Migration and CRUD API with validation
- [ ] Audit log on rule changes
- [ ] Rule status computation (active, scheduled, expired)

### Milestone 4.2: Engine
- [ ] Write the test table first
- [ ] Time window expansion and intersection helpers
- [ ] Percent, flat and rate override calculations
- [ ] Best-rule selection and metadata snapshot
- [ ] Regression tests proving Phase 1 results are unchanged with no rules

### Milestone 4.3: Integration
- [ ] Bill preview and close use the new engine version (`engine_version` bumped)
- [ ] Simulate endpoint
- [ ] Ensure closed bills before this release still display correctly (older engine version)

### Milestone 4.4: Screens
- [ ] Rule list and form with the plain-language summary
- [ ] Simulator screen
- [ ] Discount line on session screen, close screen, bill detail
- [ ] Board offer tag

### Milestone 4.5: Check against reality
- [ ] Recreate your real offers as rules on staging
- [ ] Run five real past sessions through the simulator and compare with what you charged

## 9. Tests required

- Engine tests above, including time zone edge cases and midnight crossing
- API integration: rule validation errors, worker blocked from rule endpoints, preview equals saved bill, editing a rule after billing leaves the old bill unchanged
- Regression: Phase 1 test table still passes without rules
- End to end: admin creates a rule, worker closes a qualifying session, bill shows the discount line

## 10. Acceptance criteria

- [ ] A session fully inside a 20% window gets exactly 20% off its table charge
- [ ] A session that partly overlaps the window gets the discount only on the overlapping minutes
- [ ] When two rules match, the bigger saving applies once
- [ ] The bill shows a separate discount line naming the rule
- [ ] Editing or deactivating a rule never changes an already closed bill
- [ ] A worker cannot create, edit or view the full rule details
- [ ] Simulated results for your real past sessions match your manual calculation

## 11. Release steps

Follow the checklist in `00-architecture-and-conventions.md`, section 9. Tag `v0.5.0`.

## 12. Risks and notes

| Risk | Note |
|---|---|
| Time zone bugs | Keep all rule time in club-local time, convert once, and test with fixed dates. Never use the browser's time zone |
| Overlapping rules confuse staff | Simulator and plain-language summary reduce mistakes |
| Disputes at the counter | Show the matched minutes on the bill so the worker can explain it |
| Future stacking requirement | The engine step is isolated, so changing from "best one" to "stack" is a contained change |
