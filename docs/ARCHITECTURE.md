# HomeBase — Technical Architecture

HomeBase is an invite-only management system for shared houses: rooms, occupants, house bills and how they are split, payments, expenses, schedules, maintenance, inventory, documents, reports and audit.

## 1. System overview

```mermaid
flowchart LR
  subgraph Client["Browser / iPhone PWA"]
    UI["React 19 + TypeScript<br/>Tailwind v4 · shadcn/ui · Lucide"]
    RQ["TanStack Query<br/>(in-memory cache only)"]
    FIN["lib/finance<br/>allocation · payments · balances<br/>(exact integer cents)"]
    SW["Service worker<br/>static shell only"]
  end
  subgraph Supabase
    AUTH["Supabase Auth<br/>invite-only, PKCE"]
    PGRST["PostgREST API"]
    PG[("PostgreSQL 17<br/>RLS on every table<br/>SECURITY DEFINER finance RPCs<br/>append-only ledger · audit triggers")]
    ST["Storage<br/>private 'documents' bucket"]
    EF["Edge Function<br/>invite-admin (service role)"]
  end
  UI --> RQ --> PGRST --> PG
  UI --> AUTH
  UI -->|signed URLs| ST
  UI -->|Owner invites| EF --> AUTH
  FIN -.live previews.-> UI
  Vercel["Vercel (static hosting + headers/CSP)"] --- Client
```

**Design principles**

| Principle | How it is enforced |
|---|---|
| The server is the authority | All permission checks run in PostgreSQL (RLS + `require_permission()` in every RPC). The UI gates are convenience only. |
| No floating-point money | `NUMERIC(12,2)` in the DB; integer cents (`BigInt` for proportional maths) in TS; amounts cross the API as decimal strings. |
| Immutable financial history | Ledger tables have no UPDATE/DELETE grants or policies, and triggers reject mutation even by the table owner. Corrections are reversals and adjustments. |
| Balances are derived | `v_receivables` / `v_occupant_balances` compute outstanding from ledger rows. No balance column can drift. |
| Atomic, idempotent finance ops | Each RPC is one transaction, locks the occupant/bill row (`FOR UPDATE`), and accepts an idempotency key. |
| Full audit trail | A generic trigger writes actor, timestamp, entity, action, before/after JSON, changed fields and reason for every business table. |
| Multi-property ready | Every business row carries `property_id`; role assignments can be global or per property. The UI ships single-property-first with a switcher. |

## 2. Repository layout

```
homebase/
├─ supabase/
│  ├─ migrations/            0001 schema → 0007 storage (applied in order)
│  ├─ seeds/demo_seed.sql    DEMO data only (never auto-run)
│  ├─ seeds/demo_reset.sql   removes demo data only
│  ├─ functions/invite-admin Edge Function (Deno)
│  └─ config.toml            local CLI config (sign-up disabled)
├─ src/
│  ├─ lib/                   supabase client, money, dates, validation, export, recurrence, documents, errors, types
│  ├─ lib/finance/           allocation.ts · eligibility.ts · paymentAllocation.ts · balances.ts (+ unit tests)
│  ├─ hooks/                 useAuth (session/profile/permissions) · useProperty · useData · useOnline
│  ├─ components/ui/         shadcn/ui primitives
│  ├─ components/common/     DataTable · FormDialog · ConfirmDialog · Attachments · states · display
│  ├─ components/charts/     validated-palette chart primitives (single axis, tooltip, table view)
│  ├─ components/layout/     AppShell (sidebar / bottom nav), NotificationBell, Logo
│  └─ features/<module>/     one folder per module (pages, forms, dialogs)
├─ tests/integration/        PGlite harness + workflow and demo-seed tests
└─ docs/                     this file, DEPLOYMENT.md
```

## 3. Database ER diagram

Audit columns (`created_at`, `updated_at`, `created_by`) are omitted from the diagram for readability.

```mermaid
erDiagram
  profiles ||--o{ role_assignments : has
  roles ||--o{ role_assignments : grants
  roles ||--o{ role_permissions : includes
  permissions ||--o{ role_permissions : in
  properties ||--o{ role_assignments : "scopes (nullable = all)"

  properties ||--o{ rooms : contains
  properties ||--o{ occupants : houses
  occupants ||--o{ occupancies : has
  rooms ||--o{ occupancies : hosts
  occupancies ||--o{ occupant_contribution_rules : "custom arrangement"
  bill_categories ||--o{ occupant_contribution_rules : "per category"

  properties ||--o{ bills : incurs
  bill_categories ||--o{ bills : classifies
  recurring_bill_rules ||--o{ bills : "generates (unique per period)"
  allocation_templates ||--o{ recurring_bill_rules : default
  bills ||--o{ bill_allocations : "≤1 draft, ≤1 finalized"
  allocation_templates ||--o{ bill_allocations : used
  bill_allocations ||--o{ bill_allocation_lines : splits
  occupants ||--o{ bill_allocation_lines : charged
  occupancies ||--o{ bill_allocation_lines : "eligible via"

  occupants ||--o{ financial_adjustments : "charges / waivers"
  bill_allocation_lines ||--o{ financial_adjustments : adjusts
  occupants ||--o{ payments : pays
  payment_methods ||--o{ payments : via
  payments ||--o| payments : "reversal of"
  payments ||--o{ payment_allocations : applies
  bill_allocation_lines ||--o{ payment_allocations : settles
  financial_adjustments ||--o{ payment_allocations : settles
  occupants ||--o{ credit_balances : "credit ledger"
  payments ||--o{ credit_balances : "overpayment / refund"

  properties ||--o{ expenses : spends
  expense_categories ||--o{ expenses : classifies
  maintenance_requests ||--o{ expenses : "actual cost"
  contractors ||--o{ maintenance_requests : performs
  rooms ||--o{ maintenance_requests : location
  assets ||--o{ maintenance_requests : concerns
  maintenance_requests ||--o{ maintenance_updates : "progress (append-only)"
  rooms ||--o{ assets : located
  assets ||--o{ asset_maintenance : "service history"
  expenses ||--o| asset_maintenance : cost

  properties ||--o{ house_events : schedules
  house_events ||--o{ event_reminders : reminds
  properties ||--o{ tasks : has
  profiles ||--o{ tasks : assigned
  properties ||--o{ documents : stores
  profiles ||--o{ notifications : receives
  profiles ||--o{ notification_preferences : configures
  properties ||--o{ system_settings : "overrides (nullable = global)"
  audit_logs }o--|| properties : "about (nullable)"

  bills {
    uuid id PK
    numeric amount "NUMERIC(12,2)"
    date period_start
    date period_end
    date due_date
    text status "draft|open|void"
    bool is_estimate
    text provider_payment_status
  }
  bill_allocation_lines {
    uuid id PK
    uuid allocation_id FK
    uuid occupant_id FK
    uuid occupancy_id FK
    int eligible_days
    numeric amount
  }
  payments {
    uuid id PK
    text kind "payment|reversal|refund"
    numeric amount "signed"
    uuid reverses_payment_id "unique"
    text receipt_number "unique"
    text idempotency_key "unique"
  }
  payment_allocations {
    uuid id PK
    uuid payment_id FK
    uuid allocation_line_id FK
    uuid adjustment_id FK
    numeric amount "signed"
  }
  credit_balances {
    uuid id PK
    text entry_type "overpayment|applied|refund|reversal"
    numeric amount "signed"
  }
  audit_logs {
    uuid id PK
    uuid actor_id
    text entity_type
    text action
    jsonb before_data
    jsonb after_data
    text reason
  }
```

### Migrations

| File | Contents |
|---|---|
| `0001_core_schema` | All 36 tables, constraints, indexes. UUID PKs, `NUMERIC(12,2)` money, `TIMESTAMPTZ`, `UNIQUE NULLS NOT DISTINCT` scoping, check constraints (sign rules, date order, enum values). |
| `0002_security` | Roles, permissions and the default matrix; `has_permission()`, `has_global_permission()`, `require_permission()`, `my_permissions()`; RLS policies on every table; grants (anon gets nothing; ledger DML revoked from `authenticated`). |
| `0003_triggers_audit` | `updated_at`/`created_by` triggers, generic audit trigger, immutability guards (ledger, finalized allocations, locked bill fields, expense void-only), occupancy overlap/capacity/history guards, profile creation from `auth.users`, owner protections. |
| `0004_finance_functions` | `save_allocation_draft`, `delete_allocation_draft`, `finalize_bill_allocation`, `create_adjustment`, `record_payment`, `reverse_payment`, `apply_credit`, `refund_credit`, `void_bill`, outstanding helpers. |
| `0005_views_reports` | `v_receivables`, `v_occupant_balances`, `v_bill_summary`, `v_room_occupancy`, `v_maintenance_summary`, `v_payment_summary`; `report_monthly_financials`, `report_cost_breakdown`, `report_occupancy` (all `security_invoker`). |
| `0006_operations` | Production reference data (categories, payment methods, settings), `generate_recurring_bills`, `move_in_occupant`, `move_out_occupant`, `complete_task`, `set_maintenance_status`, `refresh_notifications`, `activate_my_profile`, `bootstrap_owner`, function grants. |
| `0007_storage` | Private `documents` bucket (25 MB, MIME allow-list) and storage policies keyed on the property id in the object path. |

## 4. Financial model

### Three separate money concepts

| Concept | Source | Never mixed with |
|---|---|---|
| **House costs** | `bills` (non-void) + `expenses` (recorded) | Collections |
| **Allocated** | finalized `bill_allocation_lines` (+ line adjustments); **owner share** = `owner_remainder` | Expenses (only bills are allocated) |
| **Collected** | `payments` of kind payment + reversal (net); refunds reported separately | Income/cost totals |

Maintenance "actual cost" is the sum of linked expenses, and asset service records link to an expense rather than holding their own cost, so nothing is counted twice.

### Receivable lifecycle

```mermaid
stateDiagram-v2
  [*] --> DraftBill: add bill / recurring rule
  DraftBill --> DraftAllocation: save_allocation_draft
  DraftAllocation --> DraftAllocation: edit / template / custom amounts
  DraftAllocation --> Finalized: finalize_bill_allocation (validated, locked)
  Finalized --> Finalized: create_adjustment (charge · waiver · credit note · correction)
  Finalized --> PartlyPaid: record_payment / apply_credit
  PartlyPaid --> Paid: outstanding = 0
  Paid --> PartlyPaid: reverse_payment (negative mirror rows)
```

**Outstanding** on a bill line = `amount + Σ adjustments − Σ payment_allocations + Σ credit applied (negative)`. A standalone charge works the same way.

### Allocation engine (`src/lib/finance/allocation.ts`)

* **Eligibility:** an occupancy is eligible when `[start_date, end_date] ∩ [period_start, period_end] ≠ ∅` (inclusive). If an occupant moved rooms mid-period, their days are summed.
* **Methods:** `equal` (by share weight), `percentage`, `fixed` (custom amounts). Manual overrides turn into a custom-amount allocation.
* **Proration:** `none`, or `daily` (share × eligible days ÷ period days).
* **Vacancy policy (prorated equal split):** `redistribute` (occupants share the whole bill) or `owner_absorbs` (occupants pay only for their days; the rest becomes an explicit owner remainder).
* **Exactness:** BigInt rationals plus largest-remainder rounding, so the lines always add up to the cent. Differences are shown before finalizing; any gap must be resolved or explicitly assigned to the owner/house.
* **Defaults:** taken from occupant contribution arrangements (exempt / weight / percentage / fixed per category), and can be overridden by allocation templates (per-room values).
* **Server validation on finalize:** Σlines + owner remainder = bill amount, every charged occupant was resident, the bill is not an estimate and not void. Finalizing is idempotent.

### Payments

* Payment allocations must be > 0 and ≤ outstanding (checked under a row lock), and their total must be ≤ the payment.
* Any unallocated remainder requires `p_excess_to_credit = true`, which writes an `overpayment` credit entry. Credit can later be applied (`apply_credit`) or refunded (`refund_credit`, which writes a negative `refund` payment).
* `reverse_payment` writes a negative `reversal` payment and negative allocation rows. It is refused if credit created by the payment has already been used.
* Idempotency keys (generated once per dialog session) make double-submits no-ops.

## 5. Security model

* **Authentication:** Supabase Auth with email + password and the PKCE flow. Public sign-up is disabled. The Owner invites administrators through the `invite-admin` Edge Function, which checks `has_global_permission('admins.manage')` and that only Owners grant Owner. It holds the service-role key server-side and writes the role assignment with the caller's JWT, so the audit log records the real actor.
* **Authorization:** five roles (Owner, Administrator, Finance Admin, Maintenance Admin, Viewer) over 28 granular permissions. The matrix is editable by Owners in the UI, except the Owner role itself. Assignments can be global or scoped to one property.
* **RLS everywhere:** property-scoped `<module>.view` / `<module>.manage` policies. Ledger tables are read-only through RLS, with DML revoked at the grant level. Notifications and preferences are owner-only. Audit logs are readable with `audit.view`.
* **Guards:** the last Owner cannot be removed or disabled, users cannot change their own status or email, and role changes are audited.
* **Files:** private bucket, path-based policies (`{property_id}/...`), short-lived signed URLs (60 s), MIME and size validation on both client and server. Metadata deletes are soft (`deleted_at`).
* **Sensitive data:** occupant IC/passport numbers are excluded from audit snapshots.
* **Errors:** `friendlyError()` shows only messages deliberately raised by HomeBase functions (validation/permission/immutability); everything else becomes a generic message.
* **Transport/headers:** HSTS, CSP, frame-deny, nosniff and a referrer policy via `vercel.json`. No secrets in the frontend (only `VITE_SUPABASE_URL` and the anon key).

## 6. PWA & offline

* `vite-plugin-pwa` (generateSW). It precaches only the static shell (HTML/JS/CSS/icons); heavy export libraries are excluded.
* Supabase REST/Auth/Storage requests are **NetworkOnly**, so no financial or personal data is written to Cache Storage. React Query keeps data in memory only (`gcTime` 10 min, never persisted).
* Offline: the shell opens, already-loaded screens stay visible, an Online/Offline indicator appears, and **all writes are blocked** (`useMut` refuses while offline), so financial operations are never queued or replayed blindly.
* Update flow: a "new version available → Reload" prompt (`registerType: 'prompt'`).
* iOS: apple-touch-icon, `apple-mobile-web-app-*` meta, `viewport-fit=cover` with safe-area padding, bottom navigation with 64 px touch targets.

## 7. Route structure

| Route | Screen | Permission |
|---|---|---|
| `/login` | Sign in | public |
| `/auth/reset` | Request password reset | public |
| `/auth/update-password` | Set new password (recovery link) | session from link |
| `/auth/accept-invite` | Invited admin sets name + password, activates profile | session from link |
| `/` | Dashboard | `dashboard.view` |
| `/properties` | Property details, rooms table | `properties.view` |
| `/rooms/:id` | Room details, occupancy history, assets, repairs | `properties.view` |
| `/occupants`, `/occupants/:id` | List with balances; detail (ledger, payments, occupancies, contribution arrangements, profile, documents) | `occupants.view` (+ `payments.view` for money) |
| `/bills`, `/bills/:id` | Bills; detail with allocation editor / finalized view, attachments | `bills.view` |
| `/bills/recurring` | Recurring bill rules | `bills.view` |
| `/payments`, `/payments/:id` | Payment ledger; printable receipt, reversal | `payments.view` |
| `/expenses` | Expenses with receipts | `expenses.view` |
| `/calendar` | Month / week / day / agenda | `calendar.view` |
| `/tasks` | Tasks & chores | `tasks.view` |
| `/maintenance`, `/maintenance/:id` | Requests + contractors; detail with progress, photos, costs | `maintenance.view` |
| `/inventory`, `/inventory/:id` | Assets; detail with service history | `inventory.view` |
| `/documents` | Document library | `documents.view` |
| `/reports` | 7 reports, PDF/Excel/CSV export | `reports.view` / `reports.export` |
| `/notifications` | Inbox + preferences | any admin |
| `/admins` | People, invites, role/permission matrix | `admins.manage` (global) |
| `/activity` | Audit log with before/after diff | `audit.view` |
| `/settings` | Property setup, categories, payment methods, templates, appearance, backup, system | `settings.manage` (appearance: all) |

## 8. Implementation phases (status)

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Vite/TS/Tailwind/shadcn, design tokens (dark navy + teal, light theme), auth flows, guards, app shell, DataTable/FormDialog/states | ✅ |
| 2. Property, rooms, occupants | CRUD, live occupancy, move-in/out RPCs, history, contribution arrangements | ✅ |
| 3. Bills & allocation engine | Categories, recurring rules (idempotent), allocation editor, templates, draft/finalize, adjustments | ✅ |
| 4. Payments & expenses | Payments with allocation, credit, refunds, reversals, receipts; expenses (void-only), maintenance links | ✅ |
| 5. Calendar, tasks, maintenance | Recurring events + reminders, recurring tasks, maintenance progress/photos/costs, contractors | ✅ |
| 6. Inventory & documents | Assets, warranty, service history; private storage, preview, metadata, expiry | ✅ |
| 7. Analytics, notifications, audit | Dashboard, reports + exports, in-app notifications with preferences, activity log | ✅ |
| 8. PWA, tests, deployment | Manifest/icons/SW, unit + integration tests, docs, Vercel config | ✅ |

### Known limitations / next steps

* Notifications are generated when an admin opens the app (and every 10 minutes while it is open), deduplicated per admin. To have them created even when nobody has the app open, schedule `refresh_notifications` with `pg_cron` per admin, or add email/push delivery (deliberately out of scope for v1).
* Tables filter, sort and paginate client-side. That is appropriate at shared-house scale; move to server-side ranges if a property exceeds tens of thousands of rows.
* Integration tests run on PGlite with stubs for Supabase's `auth` and `storage` schemas. Storage policies and the Edge Function should be smoke-tested against a real Supabase project before production use (see DEPLOYMENT.md checklist).
