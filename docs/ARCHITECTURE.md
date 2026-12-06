# HomeBase — Architecture

HomeBase is a shared-household app for **housemates who rent together**. Everyone is a tenant. It tracks the household's own money (rent contributions, the landlord payment, utility bills, shared purchases, who owes whom), chores, schedules and communication. It is **not** a landlord or property-management product: there are no tenants to screen, no portfolio and no external collection.

---

## 1. System architecture

```mermaid
flowchart LR
  subgraph Client["Browser · iPhone PWA (Vercel static hosting)"]
    UI["React 19 + TypeScript + Vite<br/>Tailwind v4 · shadcn/ui · Lucide · Recharts"]
    FORMS["React Hook Form + Zod"]
    RQ["TanStack Query<br/>memory-only cache"]
    SPLIT["lib/finance/split.ts<br/>live split preview (integer sen)"]
    SW["Service worker<br/>app shell only — no API caching"]
  end
  subgraph Supabase
    AUTH["Auth<br/>email + password, PKCE"]
    API["PostgREST"]
    PG[("PostgreSQL<br/>RLS on every table<br/>SECURITY DEFINER finance RPCs<br/>append-only obligation ledger<br/>audit triggers")]
    ST["Storage<br/>private 'household-files' bucket<br/>path = household_id/…"]
  end
  UI --> FORMS --> RQ --> API --> PG
  UI --> AUTH
  UI -->|signed URLs| ST
  SPLIT -. preview only .-> UI
```

| Decision | Why |
|---|---|
| **Database is the authority** | Every financial write is a `SECURITY DEFINER` RPC that checks membership, validates, locks, and writes in one transaction. Tables have no INSERT/UPDATE/DELETE grants for finance data. The UI's checks are only for convenience. |
| **No floating-point money** | `NUMERIC(12,2)` in Postgres. Integer sen in TypeScript. Amounts cross the API as decimal strings. |
| **Append-only ledger** | Obligations, transfers and allocations are never updated or deleted. Corrections are voids (reversal rows) and adjustments. |
| **Balances are derived** | No stored balance column can drift. Views compute outstanding amounts from ledger rows. |
| **Household isolation** | Every row carries `household_id`. RLS uses `is_household_member(household_id)`, and storage paths are prefixed by household. |
| **Invitation links, no service-role key** | The owner creates an invitation, and the app shows a link to share (WhatsApp, email). The invitee signs up and accepts it. The database checks the token hash, expiry and email. No Edge Function or service-role key is needed. |
| **Offline = read-only** | Writes are blocked while offline, with a visible banner. Financial operations are never queued silently. Nothing financial is written to disk caches. |

### Repository layout

```
homebase/
├─ supabase/migrations/      ordered SQL migrations (schema · RLS · RPCs · views · storage)
├─ supabase/seeds/           demo household with three members (dev only)
├─ src/
│  ├─ lib/                   supabase client, money, dates, validation, errors, types
│  ├─ lib/finance/split.ts   split engine (mirrors SQL compute_splits) + tests
│  ├─ hooks/                 useAuth, useHousehold, useData (React Query helpers), useOnline
│  ├─ components/ui|common|charts|layout
│  └─ features/<module>/     one folder per module
└─ tests/integration/        every migration on in-process Postgres (PGlite) with RLS on
```

---

## 2. Screens

| # | Screen | Route | Phase |
|---|---|---|---|
| 1 | Sign in · Sign up · Forgot / reset password | `/login` `/signup` `/auth/*` | 1 |
| 2 | Onboarding: create a household, or wait for an invite | `/welcome` | 1 |
| 3 | Accept invitation | `/invite/:token` | 1 |
| 4 | **Dashboard**: my balance, house spend this month, rent status, upcoming bills, recent activity (chores, events and announcements added in later phases) | `/` | 1→6 |
| 5 | **Members**: profiles, contact info, roles, invitations, remove member (owner only) | `/members` | 1 |
| 6 | **Rent**: periods, per-member contributions, landlord payments, receipts | `/rent`, `/rent/:id` | 2 |
| 7 | **Bills & Utilities**: TNB, water, internet, sewerage…; split editor; mark paid; void | `/bills`, `/bills/:id` | 2 |
| 8 | **Shared Expenses**: groceries, cleaning, repairs…; split editor; receipts | `/expenses`, `/expenses/:id` | 2 |
| 9 | **Balances & Settle up**: net per member, who owes whom, per-item outstanding, record repayment with allocation, suggestions, transfer history, adjustments | `/balances` | 2 |
| 10 | **Chores**: board, rotation rules, my chores, history | `/chores` | 3 |
| 11 | **Calendar**: bills, rent, chores, events, maintenance | `/calendar` | 3 |
| 12 | **Notice board**: announcements, pins, comments, read status | `/notices` | 4 |
| 13 | **Remarks**: feedback / complaints / suggestions → convert to chore or maintenance | `/remarks` | 4 |
| 14 | **Maintenance**: issues, photos, contractor, estimated vs actual cost | `/maintenance` | 4 |
| 15 | **Inventory** | `/inventory` | 5 |
| 16 | **Documents** | `/documents` | 5 |
| 17 | **Reports** | `/reports` | 5 |
| 18 | **Notifications** | `/notifications` | 6 |
| 19 | **Settings**: household, currency, categories, rent defaults, notifications, appearance | `/settings` | 1→6 |

Navigation: a sidebar on desktop and a bottom bar on mobile (Home · Bills · Balances · Chores · More).

---

## 3. ER diagram

```mermaid
erDiagram
  auth_users ||--|| profiles : "1:1"
  households ||--|{ household_members : has
  profiles ||--o{ household_members : "is"
  households ||--o{ household_invitations : issues
  households ||--|| household_settings : has

  households ||--o{ rent_periods : has
  rent_periods ||--|{ rent_contributions : "snapshot per member"
  rent_periods ||--o{ rent_payments : "paid to landlord"

  households ||--o{ bill_categories : defines
  households ||--o{ bills : has
  bills ||--|{ bill_splits : "share per member"

  households ||--o{ expense_categories : defines
  households ||--o{ shared_expenses : has
  shared_expenses ||--|{ expense_splits : "share per member"

  bill_splits ||--o| obligations : creates
  expense_splits ||--o| obligations : creates
  rent_contributions ||--o| obligations : creates
  rent_payments ||--o| obligations : "fronted by non-collector"
  financial_adjustments ||--|| obligations : creates

  household_members ||--o{ obligations : "debtor / creditor"
  money_transfers ||--|{ transfer_allocations : "split across"
  obligations ||--o{ transfer_allocations : "settled by"
  household_members ||--o{ money_transfers : "from / to"

  households ||--o{ chores : has
  households ||--o{ chore_rotations : has
  chore_rotations ||--o{ chores : "generates turns"
  household_members ||--o{ chores : "assigned / turn of"
  households ||--o{ house_events : has
  chores ||--o{ comments : "discussed in"
  house_events ||--o{ comments : "discussed in"

  households ||--o{ house_events : has
  house_events ||--o{ event_reminders : has
  households ||--o{ announcements : has
  households ||--o{ remarks : has
  households ||--o{ comments : "polymorphic target"
  households ||--o{ maintenance_issues : has
  maintenance_issues |o--o| shared_expenses : "cost shared as"
  remarks |o--o| maintenance_issues : "converted to"
  announcements ||--o{ announcement_reads : "read by"
  households ||--o{ inventory : has
  households ||--o{ documents : has
  households ||--o{ notifications : has
  households ||--o{ activity_logs : has
```

---

## 4. Database schema

Every table has a `uuid` PK (`gen_random_uuid()`), `household_id` FK (except `profiles`), `created_at`, `updated_at` (trigger), and `created_by` where a person authors the row. Money columns are `numeric(12,2)` with `CHECK (amount > 0)` unless noted.

### Foundation (Phase 1)

| Table | Key columns | Notes |
|---|---|---|
| `profiles` | id = auth.users.id, full_name, display_name, phone, avatar_path | Created by trigger on sign-up |
| `households` | name, address, currency `'MYR'`, owner_id | Only the owner can delete |
| `household_members` | household_id, user_id, role `owner/member`, status `active/left`, default_rent_contribution, sort_order, joined_at, left_at | `unique(household_id,user_id)`. A partial unique index allows only one active owner |
| `household_invitations` | email, role, token_hash, expires_at, invited_by, accepted_at, accepted_by, revoked_at | Only the SHA-256 of the token is stored |
| `household_settings` | household_id PK, rent_due_day, default_split_method, reminder_days_before, week_starts_on, notification prefs (jsonb) | |
| `activity_logs` | actor_id, entity_type, entity_id, action, summary, before, after | Written by trigger. Read-only for members |

### Finance (Phase 2)

| Table | Key columns | Notes |
|---|---|---|
| `bill_categories` / `expense_categories` | name, icon, color, is_archived | Seeded per household (TNB, Water, Internet, Sewerage (IWK), Gas, Other / Groceries, Cleaning, Drinking water, Equipment, Repairs, Other) |
| `rent_periods` | period_month (1st of month), total_rent, due_date, collector_member_id, status, notes, voided_at | `unique(household_id, period_month)` among non-void rows |
| `rent_contributions` | rent_period_id, member_id, amount (≥0) | **Snapshot** at creation. Must sum to total_rent. Immutable |
| `rent_payments` | rent_period_id, paid_by_member_id, amount, paid_on, method, reference, voided_at | Actual money to the landlord. The sum of active payments cannot exceed total_rent |
| `bills` | category_id, provider, title, amount, billing_start/end, due_date, split_method, paid_by_member_id, paid_on, status `unpaid/paid/void` | Splits can be edited while unpaid. They lock once paid |
| `bill_splits` | bill_id, member_id, share_amount (≥0), percent_bp, custom_input | Must sum to the bill amount |
| `shared_expenses` | category_id, description, amount, spent_on, paid_by_member_id, split_method, status `recorded/void` | Obligations are created on insert |
| `expense_splits` | expense_id, member_id, share_amount, percent_bp | Must sum to the amount |
| `obligations` | source_type `bill/expense/rent/rent_fronted/adjustment`, source_id, split_id, debtor_member_id, creditor_member_id, amount, due_date, reversed_at, reversal_reason | **The ledger.** Has `CHECK debtor ≠ creditor`. Its only allowed update is setting `reversed_*` once, which only RPCs can do |
| `money_transfers` | from_member_id, to_member_id, amount, transferred_on, method, reference, note, idempotency_key, reversed_at | Reimbursements. `unique(household_id, idempotency_key)` |
| `transfer_allocations` | transfer_id, obligation_id, amount, kind `allocate/release` | Append-only. A `release` row (negative amount) frees an allocation when its obligation is voided |
| `financial_adjustments` | debtor_member_id, creditor_member_id, amount, reason, obligation_id, reversed_at | A manual correction. It creates one obligation |

### Later phases (schema sketched now, built in the phase)

`chores` (title, category, priority, due_date, status, assigned_member_id, rotation_id + occurrence_seq, rotation_member_id, completed_by/at, status_note, remind_days_before; photos via `documents`) · `chore_rotations` (frequency daily/weekly/monthly × interval, member_order[], next_index cursor, generated_count, anchor_date/anchor_seq) · `house_events` (start/end, all_day, repeat rule, remind_minutes_before) · `comments` (target_type, target_id, parent_id) · `announcements` (is_important, pinned_at, edited_at; read receipts in `announcement_reads`) · `remarks` (kind, status open/discussing/resolved/dismissed, resolution, converted_to_type/id) · `maintenance_issues` (category, location, priority, status, responsibility landlord/household/undecided, coordinator, contractor + phone, scheduled_for, estimated/actual cost, expense_id, source_remark_id; progress updates are comments, status history comes from the audit log) · `inventory_items` (ownership shared/personal/landlord + owner, condition, location, purchase price/date/shop, warranty_until, serial, expense_id, status in_use/disposed; repairs link back via `maintenance_issues.inventory_item_id`) · reporting views `v_cost_lines` (one row per non-void bill, expense and rent month) and `v_member_costs` (each member's share and upfront payment per cost), built from costs only · `documents` · `notifications`.

**Chore rotation (as built):** `chore_rotations` holds `member_order`, `next_index` (the cursor), `generated_count`, and an anchor (`anchor_date` for turn `anchor_seq`). Turn *n* is due at `anchor_date + (n − anchor_seq) × interval`, computed from the anchor rather than step by step, so monthly turns on the 29th–31st never drift. `sync_chores` (called when the app opens and every 30 minutes) creates each turn once it is within the lookahead (min(7 days, period − 1)) as a `chores` row with `rotation_id`, `occurrence_seq` and `rotation_member_id`. Editing the schedule re-anchors from the next not-yet-created turn. Pausing then resuming re-anchors to the first date on or after today (no backlog). A member leaving is removed from every order with the cursor adjusted so the same person stays next, and their open chores become unassigned. The calendar previews future turns with an identical TypeScript implementation (parity-tested). House events are stored once with a repeat rule and expanded on the client. Comments are a generic `comments` table (target_type, target_id, one level of replies, soft delete). Reminders are computed in the client from settings (`chore_reminder_days`, `reminder_days_before`); push delivery is Phase 6.

**Chore rotation integrity:** the rotation's sequence position (`cursor`) advances only when a *rotation-sourced* occurrence is generated. A manual reassignment changes `chores.assigned_member_id` only (`rotation_member_id` keeps whose turn it was) and never touches the cursor. The next rotation turn therefore goes to whoever was next anyway.

---

## 5. Financial transaction model

### Concepts (kept strictly separate)

| Concept | Table | Counts as household spending? | Changes who-owes-whom? |
|---|---|---|---|
| **Expense / bill**: what the house consumed | `bills`, `shared_expenses`, `rent_periods.total_rent` | **Yes** | — |
| **Original payment**: who paid the outside party | `bills.paid_by`, `shared_expenses.paid_by`, `rent_payments` | — | Creates obligations |
| **Individual obligation**: member A owes member B | `obligations` | No | **Yes**, +debt |
| **Reimbursement**: A transfers money to B | `money_transfers` + `transfer_allocations` | **Never** | **Yes**, −debt |
| **Adjustment**: a manual correction with a reason | `financial_adjustments` → `obligations` | No | Yes |

### How obligations arise

* **Bill or expense paid by P**, split into shares s₁…sₙ: for every member m ≠ P with sₘ > 0, the system creates an obligation **m → P, amount sₘ**. P's own share is covered by their own payment and creates no row.
* **Rent period**: each member's contribution is snapshotted. The period has a **collector** (the housemate who pays the landlord). Every non-collector creates an obligation **member → collector, amount = contribution**.
* **Landlord payment**: recorded in `rent_payments`. When the collector pays, no obligation is created: the collector has paid what the others owe them for. When a non-collector Y pays the landlord directly, an obligation **collector → Y** is created (`rent_fronted`). The pair's net is then correct, because Y's contribution and the fronted amount cancel.
* A rent period is **Settled** only when (a) the landlord payments total `total_rent` **and** (b) every contribution obligation is fully allocated. Statuses: `open → collecting → collected → landlord_paid → settled` (computed in `v_rent_period_status`).

### Reimbursement and allocation

`record_transfer(from, to, amount, allocations?)` runs as one transaction:

1. It locks the debtor–creditor pair (an advisory lock on the pair), so two concurrent payments cannot both settle the same debt.
2. It rejects the transfer if `amount > outstanding(from → to)`, which **prevents overpayment**.
3. With explicit allocations, each allocation must be ≤ that obligation's outstanding amount, and they must sum to `amount`. Without them, it allocates oldest-first (FIFO by due date).
4. It writes `money_transfers` + `transfer_allocations`. A repeated `idempotency_key` returns the original transfer, which **prevents duplicate settlement** from a double tap.

`outstanding(obligation) = amount − Σ allocations(kind allocate) − Σ releases` (releases are negative), and it is 0 if reversed.

### Balances

* **Pairwise net** (A owes B): `Σ oblig(A→B) − Σ transfers(A→B) − Σ oblig(B→A) + Σ transfers(B→A)` over non-reversed rows.
* **Member net**: `Σ owed to me − Σ I owe`. Across the household it always sums to 0, and this is tested.
* **Settle-up suggestions** (optional): greedy matching of the largest debtor with the largest creditor over member nets. This needs at most n−1 transfers. Following a suggestion records an ordinary transfer, auto-allocated FIFO.
* **Explanations**: every balance card opens a breakdown that lists each obligation with its source (bill, expense or rent), amount, allocated amount and outstanding amount. For the pair, it also shows transfers. The user can see how the number was reached.

### Corrections

* **Void a bill / expense / rent period / rent payment**: sets `voided_at` on the source and `reversed_at` on its obligations. Any allocations against those obligations get a `release` row. That money becomes **unallocated credit** on the transfer, shown under Balances with an **Apply** action. History is never deleted.
* **Reverse a transfer**: marks it reversed and releases its allocations, so the debts reopen.
* **Adjustment**: a new obligation in either direction, with a mandatory reason.
* Everything writes an `activity_logs` row (actor, action, before/after).

### Splits (identical in SQL and TS, cross-tested)

| Method | Input | Rounding |
|---|---|---|
| Equal | participant set | `floor(total/n)` each. The leftover sen go one at a time to participants in member order |
| Percentage | basis points per participant, Σ = 10000 | Largest-remainder method, so the shares sum exactly to the total |
| Custom | amount per participant | Must sum exactly to the total. Otherwise it is rejected |

---

## 6. Security

* Supabase Auth (email + password, PKCE). A profile is created on sign-up. Without a household, the user sees only onboarding.
* RLS is enabled on **every** table. Read access is `is_household_member(household_id)`. Finance tables have no write grants: all writes go through RPCs that call `require_member()` / `require_owner()`.
* Only the owner can: invite or revoke, remove members, change roles, transfer ownership, and delete the household. The owner cannot leave without transferring ownership first.
* Storage: a private bucket. Object paths start with `household_id/`. Policies check membership, and files are served with 60-second signed URLs.
* There is no service-role key anywhere in the frontend. The CSP and security headers are set in `vercel.json`.

---

## 7. Roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **1** | Foundation, auth, household creation, invitations, members, design system, dashboard shell, settings | Sign up → create household → invite → second user accepts. Isolation tests pass |
| **2** | Rent, bills, split engine, shared expenses, reimbursements, settlement, adjustments, finance tests | All split/rent/reimbursement/balance/RLS tests pass. UI flows work end-to-end on the live DB |
| **3** | Chores + rotation, manual assignment, calendar, reminders | Rotation integrity tests pass ✓ |
| **4** | Notice board, remarks (convert → chore/maintenance), maintenance | Read receipts, conversion and repair-cost tests pass ✓ |
| **5** | Inventory, documents, reports & charts | Reports never count transfers as spending ✓ (tested) |
| **6** | Notifications (in-app + Web Push), PWA polish, security review, E2E, Vercel deploy | Security audit and notification tests pass ✓; E2E suite written (runs on a local stack) |
