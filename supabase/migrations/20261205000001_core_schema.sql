-- =====================================================================
-- HomeBase · 0001 · Core schema
-- Normalized schema for shared-house management.
-- Conventions:
--   * UUID primary keys (gen_random_uuid)
--   * NUMERIC(12,2) for all money. Never float.
--   * TIMESTAMPTZ for instants, DATE for calendar days
--   * created_at / updated_at / created_by on mutable business tables
--   * Finance ledger tables are append-only (enforced in 0003)
-- =====================================================================

-- gen_random_uuid() is built in (PostgreSQL 13+); no extension required.

-- ---------------------------------------------------------------------
-- Administrators, roles and permissions
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key,                 -- = auth.users.id
  email         text not null unique,
  full_name     text,
  phone         text,
  avatar_url    text,
  status        text not null default 'invited'
                check (status in ('invited','active','disabled')),
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique
              check (key ~ '^[a-z_]+$'),
  name        text not null,
  description text,
  rank        int not null default 0,   -- higher = more privileged (display order)
  is_system   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.permissions (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module      text not null,
  description text not null
);

create table public.role_permissions (
  role_id       uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- ---------------------------------------------------------------------
-- Properties and rooms
-- ---------------------------------------------------------------------
create table public.properties (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 120),
  address_line1  text,
  address_line2  text,
  city           text,
  state          text,
  postcode       text,
  country        text not null default 'MY',
  currency       char(3) not null default 'MYR',
  timezone       text not null default 'Asia/Kuala_Lumpur',
  notes          text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles(id)
);

-- property_id NULL = assignment applies to every property
create table public.role_assignments (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  role_id     uuid not null references public.roles(id) on delete restrict,
  property_id uuid references public.properties(id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id),
  constraint role_assignments_unique unique nulls not distinct (profile_id, role_id, property_id)
);
create index role_assignments_profile_idx on public.role_assignments(profile_id);

create table public.rooms (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references public.properties(id) on delete restrict,
  name            text not null check (length(trim(name)) between 1 and 60),
  floor           text,
  room_type       text not null default 'single'
                  check (room_type in ('single','double','master','studio','shared','other')),
  size_sqm        numeric(8,2) check (size_sqm is null or size_sqm > 0),
  base_rent       numeric(12,2) check (base_rent is null or base_rent >= 0),
  max_occupants   int not null default 1 check (max_occupants between 1 and 20),
  status          text not null default 'active'
                  check (status in ('active','maintenance','inactive')),
  has_attached_bathroom boolean not null default false,
  features        text[] not null default '{}',
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles(id),
  unique (property_id, name)
);
create index rooms_property_idx on public.rooms(property_id);

-- ---------------------------------------------------------------------
-- Occupants and occupancies (history preserved: never hard delete
-- an occupancy that has financial records — FKs are RESTRICT)
-- ---------------------------------------------------------------------
create table public.occupants (
  id                       uuid primary key default gen_random_uuid(),
  property_id              uuid not null references public.properties(id) on delete restrict,
  full_name                text not null check (length(trim(full_name)) between 1 and 120),
  preferred_name           text,
  email                    text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone                    text,
  id_number                text,          -- IC / passport (sensitive; RLS-protected)
  occupation               text,
  emergency_contact_name   text,
  emergency_contact_phone  text,
  status                   text not null default 'active'
                           check (status in ('prospective','active','former')),
  notes                    text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid references public.profiles(id)
);
create index occupants_property_idx on public.occupants(property_id, status);

create table public.occupancies (
  id                 uuid primary key default gen_random_uuid(),
  property_id        uuid not null references public.properties(id) on delete restrict,
  occupant_id        uuid not null references public.occupants(id) on delete restrict,
  room_id            uuid not null references public.rooms(id) on delete restrict,
  start_date         date not null,
  end_date           date,
  rent_amount        numeric(12,2) check (rent_amount is null or rent_amount >= 0),
  deposit_amount     numeric(12,2) check (deposit_amount is null or deposit_amount >= 0),
  bill_share_weight  numeric(6,3) not null default 1 check (bill_share_weight >= 0),
  end_reason         text,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles(id),
  check (end_date is null or end_date >= start_date)
);
create index occupancies_occupant_idx on public.occupancies(occupant_id);
create index occupancies_room_idx on public.occupancies(room_id, start_date);
create index occupancies_property_dates_idx on public.occupancies(property_id, start_date, end_date);

-- ---------------------------------------------------------------------
-- Bill categories, templates, recurring rules
-- ---------------------------------------------------------------------
create table public.bill_categories (
  id                        uuid primary key default gen_random_uuid(),
  property_id               uuid references public.properties(id) on delete cascade, -- NULL = global
  code                      text not null check (code ~ '^[a-z0-9_]+$'),
  name                      text not null,
  icon                      text not null default 'receipt',
  color                     text not null default '#14b8a6',
  default_allocation_method text not null default 'equal'
                            check (default_allocation_method in ('equal','percentage','fixed')),
  is_active                 boolean not null default true,
  sort_order                int not null default 100,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint bill_categories_code_unique unique nulls not distinct (property_id, code)
);

-- Per-occupancy custom contribution arrangements (defaults for the allocation engine)
create table public.occupant_contribution_rules (
  id                uuid primary key default gen_random_uuid(),
  occupancy_id      uuid not null references public.occupancies(id) on delete cascade,
  bill_category_id  uuid references public.bill_categories(id) on delete cascade, -- NULL = all categories
  mode              text not null check (mode in ('exempt','weight','percentage','fixed')),
  value             numeric(12,4) not null default 0 check (value >= 0),
  notes             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles(id),
  constraint contribution_rule_unique unique nulls not distinct (occupancy_id, bill_category_id),
  check (mode <> 'percentage' or value <= 100)
);

create table public.allocation_templates (
  id                      uuid primary key default gen_random_uuid(),
  property_id             uuid not null references public.properties(id) on delete cascade,
  name                    text not null,
  description             text,
  bill_category_id        uuid references public.bill_categories(id) on delete set null,
  method                  text not null check (method in ('equal','percentage','fixed')),
  proration               text not null default 'none' check (proration in ('none','daily')),
  vacancy_policy          text not null default 'redistribute'
                          check (vacancy_policy in ('redistribute','owner_absorbs')),
  allow_owner_remainder   boolean not null default false,
  -- [{ "room_id": uuid, "value": number }]  value = percent | fixed amount | weight
  room_values             jsonb not null default '[]'::jsonb,
  is_active               boolean not null default true,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id),
  unique (property_id, name),
  check (jsonb_typeof(room_values) = 'array')
);

create table public.recurring_bill_rules (
  id                      uuid primary key default gen_random_uuid(),
  property_id             uuid not null references public.properties(id) on delete cascade,
  bill_category_id        uuid not null references public.bill_categories(id) on delete restrict,
  name                    text not null,
  provider                text,
  account_number          text,
  frequency               text not null check (frequency in ('monthly','bimonthly','quarterly','yearly')),
  anchor_date             date not null,           -- start of first period
  due_days_after_period   int not null default 14 check (due_days_after_period between 0 and 120),
  estimated_amount        numeric(12,2) not null default 0 check (estimated_amount >= 0),
  allocation_template_id  uuid references public.allocation_templates(id) on delete set null,
  end_date                date,
  is_active               boolean not null default true,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id)
);

-- ---------------------------------------------------------------------
-- Bills and allocations
-- ---------------------------------------------------------------------
create table public.bills (
  id                      uuid primary key default gen_random_uuid(),
  property_id             uuid not null references public.properties(id) on delete restrict,
  bill_category_id        uuid not null references public.bill_categories(id) on delete restrict,
  recurring_rule_id       uuid references public.recurring_bill_rules(id) on delete set null,
  title                   text not null check (length(trim(title)) between 1 and 160),
  provider                text,
  account_number          text,
  reference               text,                       -- invoice / statement number
  period_start            date not null,
  period_end              date not null,
  issue_date              date,
  due_date                date not null,
  amount                  numeric(12,2) not null check (amount >= 0),
  is_estimate             boolean not null default false,
  status                  text not null default 'draft' check (status in ('draft','open','void')),
  void_reason             text,
  provider_payment_status text not null default 'unpaid'
                          check (provider_payment_status in ('unpaid','paid')),
  provider_paid_date      date,
  provider_paid_method    text,
  notes                   text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id),
  check (period_end >= period_start),
  check (status <> 'void' or void_reason is not null),
  -- Duplicate-generation guard for recurring rules
  constraint bills_recurring_period_unique unique (recurring_rule_id, period_start)
);
create index bills_property_due_idx on public.bills(property_id, due_date);
create index bills_category_idx on public.bills(bill_category_id);

create table public.bill_allocations (
  id                uuid primary key default gen_random_uuid(),
  bill_id           uuid not null references public.bills(id) on delete restrict,
  status            text not null default 'draft' check (status in ('draft','finalized')),
  method            text not null check (method in ('equal','percentage','fixed')),
  proration         text not null default 'none' check (proration in ('none','daily')),
  vacancy_policy    text not null default 'redistribute'
                    check (vacancy_policy in ('redistribute','owner_absorbs')),
  template_id       uuid references public.allocation_templates(id) on delete set null,
  owner_remainder   numeric(12,2) not null default 0 check (owner_remainder >= 0),
  notes             text,
  finalized_at      timestamptz,
  finalized_by      uuid references public.profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles(id),
  check (status <> 'finalized' or finalized_at is not null)
);
-- at most one draft and one finalized allocation per bill
create unique index bill_allocations_one_final on public.bill_allocations(bill_id) where status = 'finalized';
create unique index bill_allocations_one_draft on public.bill_allocations(bill_id) where status = 'draft';

create table public.bill_allocation_lines (
  id              uuid primary key default gen_random_uuid(),
  allocation_id   uuid not null references public.bill_allocations(id) on delete cascade,
  occupant_id     uuid not null references public.occupants(id) on delete restrict,
  occupancy_id    uuid references public.occupancies(id) on delete restrict,
  room_id         uuid references public.rooms(id) on delete restrict,
  basis_value     numeric(12,4),          -- percent / fixed / weight as entered
  eligible_days   int check (eligible_days is null or eligible_days >= 0),
  period_days     int check (period_days is null or period_days > 0),
  amount          numeric(12,2) not null check (amount >= 0),
  note            text,
  created_at      timestamptz not null default now(),
  unique (allocation_id, occupant_id)
);
create index bill_allocation_lines_occupant_idx on public.bill_allocation_lines(occupant_id);

-- ---------------------------------------------------------------------
-- Payments ledger (append-only)
-- ---------------------------------------------------------------------
create table public.payment_methods (
  code        text primary key check (code ~ '^[a-z0-9_]+$'),
  name        text not null,
  is_active   boolean not null default true,
  sort_order  int not null default 100,
  created_at  timestamptz not null default now()
);

-- Signed adjustments to what an occupant owes. Positive = increases debt.
create table public.financial_adjustments (
  id                  uuid primary key default gen_random_uuid(),
  property_id         uuid not null references public.properties(id) on delete restrict,
  occupant_id         uuid not null references public.occupants(id) on delete restrict,
  allocation_line_id  uuid references public.bill_allocation_lines(id) on delete restrict,
  adjustment_type     text not null check (adjustment_type in ('charge','credit_note','waiver','correction')),
  amount              numeric(12,2) not null check (amount <> 0),
  description         text,
  due_date            date,
  reason              text not null check (length(trim(reason)) >= 3),
  idempotency_key     text unique,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id),
  -- A standalone charge must be positive and is itself a receivable
  check (allocation_line_id is not null or (adjustment_type = 'charge' and amount > 0))
);
create index financial_adjustments_occupant_idx on public.financial_adjustments(occupant_id);
create index financial_adjustments_line_idx on public.financial_adjustments(allocation_line_id);

create sequence public.receipt_number_seq;

create table public.payments (
  id                  uuid primary key default gen_random_uuid(),
  property_id         uuid not null references public.properties(id) on delete restrict,
  occupant_id         uuid not null references public.occupants(id) on delete restrict,
  kind                text not null default 'payment' check (kind in ('payment','reversal','refund')),
  reverses_payment_id uuid unique references public.payments(id) on delete restrict,
  amount              numeric(12,2) not null,
  payment_method      text not null references public.payment_methods(code),
  reference           text,
  paid_at             date not null,
  receipt_number      text not null unique,
  notes               text,
  reason              text,
  idempotency_key     text unique,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id),
  check (
    (kind = 'payment'  and amount > 0 and reverses_payment_id is null) or
    (kind = 'reversal' and amount < 0 and reverses_payment_id is not null and reason is not null) or
    (kind = 'refund'   and amount < 0 and reverses_payment_id is null and reason is not null)
  )
);
create index payments_occupant_idx on public.payments(occupant_id, paid_at);
create index payments_property_date_idx on public.payments(property_id, paid_at);

-- Applies money from a payment to a receivable: a bill allocation line
-- or a standalone charge adjustment. Reversal rows are negative.
create table public.payment_allocations (
  id                      uuid primary key default gen_random_uuid(),
  payment_id              uuid not null references public.payments(id) on delete restrict,
  allocation_line_id      uuid references public.bill_allocation_lines(id) on delete restrict,
  adjustment_id           uuid references public.financial_adjustments(id) on delete restrict,
  amount                  numeric(12,2) not null check (amount <> 0),
  reverses_allocation_id  uuid unique references public.payment_allocations(id) on delete restrict,
  created_at              timestamptz not null default now(),
  check (num_nonnulls(allocation_line_id, adjustment_id) = 1)
);
create index payment_allocations_payment_idx on public.payment_allocations(payment_id);
create index payment_allocations_line_idx on public.payment_allocations(allocation_line_id);
create index payment_allocations_adj_idx on public.payment_allocations(adjustment_id);

-- Occupant credit ledger. Balance = SUM(amount); never allowed below zero.
create table public.credit_balances (
  id                  uuid primary key default gen_random_uuid(),
  property_id         uuid not null references public.properties(id) on delete restrict,
  occupant_id         uuid not null references public.occupants(id) on delete restrict,
  entry_type          text not null check (entry_type in ('overpayment','applied','refund','reversal')),
  amount              numeric(12,2) not null check (amount <> 0),
  payment_id          uuid references public.payments(id) on delete restrict,
  allocation_line_id  uuid references public.bill_allocation_lines(id) on delete restrict,
  adjustment_id       uuid references public.financial_adjustments(id) on delete restrict,
  reason              text,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id),
  check (entry_type <> 'overpayment' or amount > 0),
  check (entry_type not in ('applied','refund','reversal') or amount < 0)
);
create index credit_balances_occupant_idx on public.credit_balances(occupant_id);

-- ---------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------
create table public.expense_categories (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid references public.properties(id) on delete cascade,
  code        text not null check (code ~ '^[a-z0-9_]+$'),
  name        text not null,
  color       text not null default '#64748b',
  is_active   boolean not null default true,
  sort_order  int not null default 100,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint expense_categories_code_unique unique nulls not distinct (property_id, code)
);

create table public.contractors (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name        text not null,
  company     text,
  trade       text,
  phone       text,
  email       text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  rating      smallint check (rating between 1 and 5),
  notes       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id)
);

-- ---------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------
create table public.assets (
  id               uuid primary key default gen_random_uuid(),
  property_id      uuid not null references public.properties(id) on delete restrict,
  room_id          uuid references public.rooms(id) on delete set null,
  name             text not null,
  category         text not null default 'appliance'
                   check (category in ('appliance','furniture','electronics','fixture','kitchenware','other')),
  brand            text,
  model            text,
  serial_number    text,
  purchase_date    date,
  purchase_price   numeric(12,2) check (purchase_price is null or purchase_price >= 0),
  vendor           text,
  warranty_expiry  date,
  condition        text not null default 'good'
                   check (condition in ('new','good','fair','poor','broken','disposed')),
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references public.profiles(id)
);
create index assets_property_idx on public.assets(property_id);
create index assets_serial_idx on public.assets(serial_number);

-- ---------------------------------------------------------------------
-- Maintenance
-- ---------------------------------------------------------------------
create table public.maintenance_requests (
  id                      uuid primary key default gen_random_uuid(),
  property_id             uuid not null references public.properties(id) on delete restrict,
  room_id                 uuid references public.rooms(id) on delete set null,
  asset_id                uuid references public.assets(id) on delete set null,
  contractor_id           uuid references public.contractors(id) on delete set null,
  assigned_to             uuid references public.profiles(id) on delete set null,
  reported_by_occupant_id uuid references public.occupants(id) on delete set null,
  title                   text not null check (length(trim(title)) between 1 and 160),
  description             text,
  category                text not null default 'other'
                          check (category in ('plumbing','electrical','appliance','structural','aircon','pest','cleaning','internet','other')),
  priority                text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  status                  text not null default 'reported'
                          check (status in ('reported','scheduled','in_progress','on_hold','completed','cancelled')),
  reported_date           date not null default current_date,
  scheduled_date          date,
  completed_date          date,
  cost_estimate           numeric(12,2) check (cost_estimate is null or cost_estimate >= 0),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id),
  check (status <> 'completed' or completed_date is not null)
);
create index maintenance_property_status_idx on public.maintenance_requests(property_id, status);

-- Append-only progress history
create table public.maintenance_updates (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.maintenance_requests(id) on delete cascade,
  status_from  text,
  status_to    text,
  note         text not null,
  created_at   timestamptz not null default now(),
  created_by   uuid references public.profiles(id)
);
create index maintenance_updates_request_idx on public.maintenance_updates(request_id, created_at);

create table public.expenses (
  id                      uuid primary key default gen_random_uuid(),
  property_id             uuid not null references public.properties(id) on delete restrict,
  expense_category_id     uuid not null references public.expense_categories(id) on delete restrict,
  maintenance_request_id  uuid references public.maintenance_requests(id) on delete set null,
  asset_id                uuid references public.assets(id) on delete set null,
  contractor_id           uuid references public.contractors(id) on delete set null,
  vendor                  text,
  description             text not null check (length(trim(description)) between 1 and 300),
  expense_date            date not null,
  amount                  numeric(12,2) not null check (amount > 0),
  payment_method          text references public.payment_methods(code),
  reference               text,
  status                  text not null default 'recorded' check (status in ('recorded','void')),
  void_reason             text,
  notes                   text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id),
  check (status <> 'void' or void_reason is not null)
);
create index expenses_property_date_idx on public.expenses(property_id, expense_date);
create index expenses_maintenance_idx on public.expenses(maintenance_request_id);

create table public.asset_maintenance (
  id                      uuid primary key default gen_random_uuid(),
  asset_id                uuid not null references public.assets(id) on delete cascade,
  service_date            date not null,
  description             text not null,
  contractor_id           uuid references public.contractors(id) on delete set null,
  maintenance_request_id  uuid references public.maintenance_requests(id) on delete set null,
  expense_id              uuid references public.expenses(id) on delete set null, -- cost lives on the expense (no double count)
  next_service_date       date,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles(id)
);
create index asset_maintenance_asset_idx on public.asset_maintenance(asset_id, service_date);

-- ---------------------------------------------------------------------
-- Calendar & tasks
-- ---------------------------------------------------------------------
create table public.house_events (
  id                   uuid primary key default gen_random_uuid(),
  property_id          uuid not null references public.properties(id) on delete cascade,
  title                text not null check (length(trim(title)) between 1 and 160),
  description          text,
  event_type           text not null default 'general'
                       check (event_type in ('general','inspection','meeting','cleaning','maintenance','viewing','other')),
  start_at             timestamptz not null,
  end_at               timestamptz not null,
  all_day              boolean not null default false,
  location             text,
  recurrence           text not null default 'none'
                       check (recurrence in ('none','daily','weekly','monthly','yearly')),
  recurrence_interval  int not null default 1 check (recurrence_interval between 1 and 365),
  recurrence_until     date,
  color                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  check (end_at >= start_at)
);
create index house_events_property_start_idx on public.house_events(property_id, start_at);

create table public.event_reminders (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.house_events(id) on delete cascade,
  minutes_before  int not null check (minutes_before between 0 and 43200),
  created_at      timestamptz not null default now(),
  unique (event_id, minutes_before)
);

create table public.tasks (
  id                   uuid primary key default gen_random_uuid(),
  property_id          uuid not null references public.properties(id) on delete cascade,
  series_id            uuid,                  -- groups recurring instances (= first instance id)
  title                text not null check (length(trim(title)) between 1 and 160),
  description          text,
  task_type            text not null default 'task' check (task_type in ('task','chore')),
  priority             text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  status               text not null default 'todo'
                       check (status in ('todo','in_progress','blocked','done','cancelled')),
  assigned_to          uuid references public.profiles(id) on delete set null,
  room_id              uuid references public.rooms(id) on delete set null,
  due_date             date,
  recurrence           text not null default 'none' check (recurrence in ('none','daily','weekly','monthly')),
  recurrence_interval  int not null default 1 check (recurrence_interval between 1 and 365),
  completed_at         timestamptz,
  completed_by         uuid references public.profiles(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  check (recurrence = 'none' or due_date is not null),
  constraint tasks_series_due_unique unique (series_id, due_date)
);
create index tasks_property_status_idx on public.tasks(property_id, status, due_date);

-- ---------------------------------------------------------------------
-- Documents (files in Supabase Storage, metadata here)
-- ---------------------------------------------------------------------
create table public.documents (
  id                     uuid primary key default gen_random_uuid(),
  property_id            uuid not null references public.properties(id) on delete restrict,
  category               text not null default 'other'
                         check (category in ('agreement','bill','receipt','invoice','warranty','manual','photo','id','insurance','other')),
  title                  text not null check (length(trim(title)) between 1 and 200),
  description            text,
  storage_path           text not null unique,
  file_name              text not null,
  mime_type              text not null,
  size_bytes             bigint not null check (size_bytes > 0 and size_bytes <= 26214400), -- 25 MB
  entity_type            text check (entity_type in ('bill','expense','payment','maintenance','asset','occupant','room','property')),
  entity_id              uuid,
  tags                   text[] not null default '{}',
  issue_date             date,
  expiry_date            date,
  reminder_days_before   int check (reminder_days_before is null or reminder_days_before between 0 and 365),
  deleted_at             timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  created_by             uuid references public.profiles(id),
  check ((entity_type is null) = (entity_id is null))
);
create index documents_property_idx on public.documents(property_id, category) where deleted_at is null;
create index documents_entity_idx on public.documents(entity_type, entity_id) where deleted_at is null;
create index documents_expiry_idx on public.documents(expiry_date) where deleted_at is null and expiry_date is not null;

-- ---------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------
create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  property_id  uuid references public.properties(id) on delete cascade,
  type         text not null check (type in ('bill_due','bill_overdue','payment','task_due','maintenance','document_expiry','event_reminder','warranty_expiry','system')),
  title        text not null,
  body         text,
  link         text,
  entity_type  text,
  entity_id    uuid,
  dedupe_key   text not null,
  read_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (profile_id, dedupe_key)
);
create index notifications_profile_idx on public.notifications(profile_id, read_at, created_at desc);

create table public.notification_preferences (
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  type         text not null check (type in ('bill_due','bill_overdue','payment','task_due','maintenance','document_expiry','event_reminder','warranty_expiry','system')),
  enabled      boolean not null default true,
  days_before  int not null default 3 check (days_before between 0 and 60),
  updated_at   timestamptz not null default now(),
  primary key (profile_id, type)
);

-- ---------------------------------------------------------------------
-- Audit log (append-only) & settings
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  actor_id        uuid,
  actor_email     text,
  property_id     uuid,
  entity_type     text not null,
  entity_id       uuid,
  action          text not null,
  before_data     jsonb,
  after_data      jsonb,
  changed_fields  text[],
  reason          text
);
create index audit_logs_occurred_idx on public.audit_logs(occurred_at desc);
create index audit_logs_entity_idx on public.audit_logs(entity_type, entity_id);
create index audit_logs_property_idx on public.audit_logs(property_id, occurred_at desc);

create table public.system_settings (
  id           uuid primary key default gen_random_uuid(),
  property_id  uuid references public.properties(id) on delete cascade,
  key          text not null check (key ~ '^[a-z0-9_.]+$'),
  value        jsonb not null,
  updated_at   timestamptz not null default now(),
  updated_by   uuid references public.profiles(id),
  constraint system_settings_unique unique nulls not distinct (property_id, key)
);
