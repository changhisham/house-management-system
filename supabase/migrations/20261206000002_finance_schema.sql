-- =====================================================================
-- HomeBase · 0002 · Finance schema
-- Rent, bills, shared expenses, the obligation ledger, reimbursements
-- (transfers + allocations), adjustments and file attachments.
--
-- Separation of concepts (see docs/ARCHITECTURE.md §5):
--   spending        → rent_periods.total_rent, bills.amount, shared_expenses.amount
--   original payer  → bills.paid_by_member_id, shared_expenses.paid_by_member_id, rent_payments
--   obligations     → obligations (member A owes member B)
--   reimbursements  → money_transfers + transfer_allocations (never spending)
-- =====================================================================

-- ---------- categories ------------------------------------------------

create table public.bill_categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  icon text not null default 'receipt',
  color text not null default '#2dd4bf' check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index bill_categories_name on public.bill_categories (household_id, lower(name));
create trigger bill_categories_updated before update on public.bill_categories for each row execute function public.set_updated_at();

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  icon text not null default 'shopping-cart',
  color text not null default '#2dd4bf' check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index expense_categories_name on public.expense_categories (household_id, lower(name));
create trigger expense_categories_updated before update on public.expense_categories for each row execute function public.set_updated_at();

-- ---------- rent ------------------------------------------------------

create table public.rent_periods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  total_rent numeric(12,2) not null check (total_rent > 0),
  due_date date not null,
  collector_member_id uuid not null references public.household_members (id),
  notes text check (notes is null or char_length(notes) <= 1000),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index rent_periods_month on public.rent_periods (household_id, period_month) where voided_at is null;
create trigger rent_periods_updated before update on public.rent_periods for each row execute function public.set_updated_at();

create table public.rent_contributions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  rent_period_id uuid not null references public.rent_periods (id) on delete cascade,
  member_id uuid not null references public.household_members (id),
  amount numeric(12,2) not null check (amount >= 0),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rent_period_id, member_id)
);

create table public.rent_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  rent_period_id uuid not null references public.rent_periods (id) on delete cascade,
  paid_by_member_id uuid not null references public.household_members (id),
  amount numeric(12,2) not null check (amount > 0),
  paid_on date not null,
  method text not null default 'bank_transfer' check (method in ('bank_transfer', 'duitnow', 'tng', 'cash', 'cheque', 'other')),
  reference text check (reference is null or char_length(reference) <= 120),
  notes text check (notes is null or char_length(notes) <= 1000),
  idempotency_key text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, idempotency_key)
);
create index rent_payments_period on public.rent_payments (rent_period_id);
create trigger rent_payments_updated before update on public.rent_payments for each row execute function public.set_updated_at();

-- ---------- bills -----------------------------------------------------

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  category_id uuid not null references public.bill_categories (id),
  title text not null check (char_length(trim(title)) between 1 and 120),
  provider text check (provider is null or char_length(provider) <= 80),
  amount numeric(12,2) not null check (amount > 0),
  billing_start date,
  billing_end date,
  due_date date,
  split_method text not null check (split_method in ('equal', 'percentage', 'custom')),
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'void')),
  paid_by_member_id uuid references public.household_members (id),
  paid_on date,
  payment_method text check (payment_method is null or payment_method in ('bank_transfer', 'duitnow', 'tng', 'cash', 'card', 'autodebit', 'other')),
  payment_reference text check (payment_reference is null or char_length(payment_reference) <= 120),
  notes text check (notes is null or char_length(notes) <= 1000),
  idempotency_key text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, idempotency_key),
  constraint bills_period check (billing_end is null or billing_start is null or billing_end >= billing_start),
  constraint bills_paid_fields check ((paid_by_member_id is null) = (paid_on is null)),
  constraint bills_status_payer check ((status <> 'paid' or paid_by_member_id is not null) and (status <> 'unpaid' or paid_by_member_id is null)),
  constraint bills_void_fields check ((status = 'void') = (voided_at is not null))
);
create index bills_household_due on public.bills (household_id, due_date);
create trigger bills_updated before update on public.bills for each row execute function public.set_updated_at();

create table public.bill_splits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  bill_id uuid not null references public.bills (id) on delete cascade,
  member_id uuid not null references public.household_members (id),
  share_amount numeric(12,2) not null check (share_amount >= 0),
  percent_bp int check (percent_bp is null or percent_bp between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bill_id, member_id)
);

-- ---------- shared expenses -------------------------------------------

create table public.shared_expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  category_id uuid not null references public.expense_categories (id),
  description text not null check (char_length(trim(description)) between 1 and 160),
  merchant text check (merchant is null or char_length(merchant) <= 80),
  amount numeric(12,2) not null check (amount > 0),
  spent_on date not null,
  paid_by_member_id uuid not null references public.household_members (id),
  split_method text not null check (split_method in ('equal', 'percentage', 'custom')),
  status text not null default 'recorded' check (status in ('recorded', 'void')),
  notes text check (notes is null or char_length(notes) <= 1000),
  idempotency_key text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, idempotency_key),
  constraint expenses_void_fields check ((status = 'void') = (voided_at is not null))
);
create index shared_expenses_household_date on public.shared_expenses (household_id, spent_on desc);
create trigger shared_expenses_updated before update on public.shared_expenses for each row execute function public.set_updated_at();

create table public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  expense_id uuid not null references public.shared_expenses (id) on delete cascade,
  member_id uuid not null references public.household_members (id),
  share_amount numeric(12,2) not null check (share_amount >= 0),
  percent_bp int check (percent_bp is null or percent_bp between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (expense_id, member_id)
);

-- ---------- the obligation ledger -------------------------------------

create table public.obligations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  source_type text not null check (source_type in ('bill', 'expense', 'rent', 'rent_fronted', 'adjustment', 'simplified')),
  source_id uuid not null,
  split_id uuid,
  debtor_member_id uuid not null references public.household_members (id),
  creditor_member_id uuid not null references public.household_members (id),
  amount numeric(12,2) not null check (amount > 0),
  due_date date,
  description text not null,
  reversed_at timestamptz,
  reversed_by uuid references public.profiles (id) on delete set null,
  reversal_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint obligations_distinct_parties check (debtor_member_id <> creditor_member_id)
);
create index obligations_pair on public.obligations (household_id, debtor_member_id, creditor_member_id) where reversed_at is null;
create index obligations_source on public.obligations (source_type, source_id);
create trigger obligations_updated before update on public.obligations for each row execute function public.set_updated_at();

create table public.money_transfers (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  from_member_id uuid not null references public.household_members (id),
  to_member_id uuid not null references public.household_members (id),
  amount numeric(12,2) not null check (amount > 0),
  transferred_on date not null,
  method text not null default 'bank_transfer' check (method in ('bank_transfer', 'duitnow', 'tng', 'cash', 'offset', 'other')),
  reference text check (reference is null or char_length(reference) <= 120),
  note text check (note is null or char_length(note) <= 500),
  offset_group uuid,
  idempotency_key text,
  reversed_at timestamptz,
  reversed_by uuid references public.profiles (id) on delete set null,
  reversal_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, idempotency_key),
  constraint transfers_distinct_parties check (from_member_id <> to_member_id),
  constraint transfers_offset_method check ((method = 'offset') = (offset_group is not null))
);
create index money_transfers_pair on public.money_transfers (household_id, from_member_id, to_member_id) where reversed_at is null;
create trigger money_transfers_updated before update on public.money_transfers for each row execute function public.set_updated_at();

create table public.transfer_allocations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  transfer_id uuid not null references public.money_transfers (id) on delete cascade,
  obligation_id uuid not null references public.obligations (id) on delete cascade,
  amount numeric(12,2) not null,
  kind text not null check (kind in ('allocate', 'release')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint allocations_sign check ((kind = 'allocate' and amount > 0) or (kind = 'release' and amount < 0))
);
create index transfer_allocations_obligation on public.transfer_allocations (obligation_id);
create index transfer_allocations_transfer on public.transfer_allocations (transfer_id);

create table public.financial_adjustments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  debtor_member_id uuid not null references public.household_members (id),
  creditor_member_id uuid not null references public.household_members (id),
  amount numeric(12,2) not null check (amount > 0),
  reason text not null check (char_length(trim(reason)) between 3 and 500),
  adjusted_on date not null default current_date,
  obligation_id uuid references public.obligations (id),
  reversed_at timestamptz,
  reversed_by uuid references public.profiles (id) on delete set null,
  reversal_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint adjustments_distinct_parties check (debtor_member_id <> creditor_member_id)
);
create trigger financial_adjustments_updated before update on public.financial_adjustments for each row execute function public.set_updated_at();

-- ---------- documents (receipts, bills, agreements…) -------------------

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 160),
  category text not null default 'other' check (category in ('agreement', 'receipt', 'utility_bill', 'invoice', 'warranty', 'manual', 'photo', 'other')),
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  entity_type text check (entity_type is null or entity_type in ('bill', 'expense', 'rent_period', 'rent_payment', 'transfer', 'chore', 'maintenance', 'inventory', 'remark', 'announcement')),
  entity_id uuid,
  uploaded_by uuid references public.profiles (id) on delete set null,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_path_scoped check (storage_path like household_id::text || '/%')
);
create index documents_entity on public.documents (entity_type, entity_id) where deleted_at is null;
create index documents_household on public.documents (household_id, created_at desc) where deleted_at is null;
create trigger documents_updated before update on public.documents for each row execute function public.set_updated_at();

-- ---------- immutability guards ---------------------------------------
-- Defence in depth: clients have no write grants on these tables and every
-- write goes through an RPC, but the guards stop even buggy RPCs (or a
-- table owner) from rewriting financial history. `homebase.purge` is set
-- only by delete_household().

create or replace function public.guard_financial_row() returns trigger
language plpgsql as $$
-- tg_argv lists the columns that may change. A plain name may be set once
-- (null -> value, e.g. voided_at); a name prefixed with '~' is freely
-- editable (e.g. notes). Every other column is frozen.
declare
  v_arg text;
  v_cols text[] := '{}';
  v_once text[] := '{}';
begin
  if coalesce(current_setting('homebase.purge', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Financial records cannot be deleted. Void them instead.';
  end if;
  if tg_nargs > 0 then
    foreach v_arg in array tg_argv loop
      v_cols := v_cols || ltrim(v_arg, '~');
      if left(v_arg, 1) <> '~' then v_once := v_once || v_arg; end if;
    end loop;
  end if;
  if (to_jsonb(old) - v_cols - 'updated_at') is distinct from (to_jsonb(new) - v_cols - 'updated_at') then
    raise exception using errcode = '55000', message = 'This financial record is final and cannot be edited. Void it or add an adjustment.';
  end if;
  foreach v_arg in array v_once loop
    if to_jsonb(old) ->> v_arg is not null and (to_jsonb(old) -> v_arg) is distinct from (to_jsonb(new) -> v_arg) then
      raise exception using errcode = '55000', message = 'This record has already been voided.';
    end if;
  end loop;
  return new;
end $$;

create trigger obligations_guard before update or delete on public.obligations
  for each row execute function public.guard_financial_row('reversed_at', 'reversed_by', 'reversal_reason');
create trigger money_transfers_guard before update or delete on public.money_transfers
  for each row execute function public.guard_financial_row('reversed_at', 'reversed_by', 'reversal_reason');
create trigger transfer_allocations_guard before update or delete on public.transfer_allocations
  for each row execute function public.guard_financial_row();
create trigger rent_contributions_guard before update or delete on public.rent_contributions
  for each row execute function public.guard_financial_row();
create trigger expense_splits_guard before update or delete on public.expense_splits
  for each row execute function public.guard_financial_row();
create trigger rent_payments_guard before update or delete on public.rent_payments
  for each row execute function public.guard_financial_row('voided_at', 'voided_by', 'void_reason');
create trigger rent_periods_guard before update or delete on public.rent_periods
  for each row execute function public.guard_financial_row('voided_at', 'voided_by', 'void_reason', '~notes');
create trigger shared_expenses_guard before update or delete on public.shared_expenses
  for each row execute function public.guard_financial_row('voided_at', 'voided_by', 'void_reason', '~status', '~notes');
create trigger financial_adjustments_guard before update or delete on public.financial_adjustments
  for each row execute function public.guard_financial_row('reversed_at', 'reversed_by', 'reversal_reason', 'obligation_id');

-- Bills are editable while unpaid; once paid only descriptive fields may change.
create or replace function public.guard_bill() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('homebase.purge', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Bills cannot be deleted. Void them instead.';
  end if;
  if old.status = 'void' then
    if (to_jsonb(old) - 'notes' - 'updated_at') is distinct from (to_jsonb(new) - 'notes' - 'updated_at') then
      raise exception using errcode = '55000', message = 'This bill has been voided and cannot be changed.';
    end if;
  elsif old.status = 'paid' then
    if new.status = 'unpaid'
       or (to_jsonb(old) - array['title', 'provider', 'category_id', 'notes', 'status', 'voided_at', 'voided_by', 'void_reason', 'updated_at'])
          is distinct from
          (to_jsonb(new) - array['title', 'provider', 'category_id', 'notes', 'status', 'voided_at', 'voided_by', 'void_reason', 'updated_at']) then
      raise exception using errcode = '55000', message = 'This bill has been paid, so its amount and split are final. Void it and record it again, or add an adjustment.';
    end if;
  end if;
  return new;
end $$;
create trigger bills_guard before update or delete on public.bills for each row execute function public.guard_bill();

create or replace function public.guard_bill_split() returns trigger
language plpgsql as $$
declare v_status text;
begin
  if coalesce(current_setting('homebase.purge', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  select status into v_status from public.bills where id = coalesce(new.bill_id, old.bill_id);
  if v_status is distinct from 'unpaid' then
    raise exception using errcode = '55000', message = 'The split of a paid or voided bill cannot be changed.';
  end if;
  return coalesce(new, old);
end $$;
create trigger bill_splits_guard before insert or update or delete on public.bill_splits
  for each row execute function public.guard_bill_split();

-- ---------- audit -----------------------------------------------------

create trigger bill_categories_audit after insert or update on public.bill_categories for each row execute function public.log_activity();
create trigger expense_categories_audit after insert or update on public.expense_categories for each row execute function public.log_activity();
create trigger rent_periods_audit after insert or update on public.rent_periods for each row execute function public.log_activity();
create trigger rent_payments_audit after insert or update on public.rent_payments for each row execute function public.log_activity();
create trigger bills_audit after insert or update on public.bills for each row execute function public.log_activity();
create trigger shared_expenses_audit after insert or update on public.shared_expenses for each row execute function public.log_activity();
create trigger money_transfers_audit after insert or update on public.money_transfers for each row execute function public.log_activity();
create trigger financial_adjustments_audit after insert or update on public.financial_adjustments for each row execute function public.log_activity();
create trigger obligations_audit after update on public.obligations for each row execute function public.log_activity();
create trigger documents_audit after insert or update on public.documents for each row execute function public.log_activity();

-- ---------- RLS -------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['bill_categories', 'expense_categories', 'rent_periods', 'rent_contributions', 'rent_payments',
    'bills', 'bill_splits', 'shared_expenses', 'expense_splits', 'obligations', 'money_transfers',
    'transfer_allocations', 'financial_adjustments', 'documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_household_member(household_id))', t || '_select', t);
  end loop;
end $$;

-- Categories and documents are shared, non-financial records: members write directly.
grant insert (household_id, name, icon, color, sort_order, created_by), update (name, icon, color, is_archived, sort_order)
  on public.bill_categories, public.expense_categories to authenticated;
create policy bill_categories_insert on public.bill_categories for insert to authenticated
  with check (public.is_household_member(household_id) and created_by = auth.uid());
create policy bill_categories_update on public.bill_categories for update to authenticated
  using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
create policy expense_categories_insert on public.expense_categories for insert to authenticated
  with check (public.is_household_member(household_id) and created_by = auth.uid());
create policy expense_categories_update on public.expense_categories for update to authenticated
  using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

grant insert (household_id, title, category, storage_path, file_name, mime_type, size_bytes, entity_type, entity_id, uploaded_by, created_by),
  update (title, category, deleted_at) on public.documents to authenticated;
create policy documents_insert on public.documents for insert to authenticated
  with check (public.is_household_member(household_id) and uploaded_by = auth.uid() and created_by = auth.uid());
create policy documents_update on public.documents for update to authenticated
  using (public.is_household_member(household_id) and deleted_at is null)
  with check (public.is_household_member(household_id));

-- ---------- storage (private bucket, household-scoped paths) ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('household-files', 'household-files', false, 26214400,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'text/plain', 'text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy household_files_select on storage.objects for select to authenticated
  using (bucket_id = 'household-files' and public.is_household_member(public.safe_uuid((storage.foldername(name))[1])));
create policy household_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'household-files' and public.is_household_member(public.safe_uuid((storage.foldername(name))[1])));
create policy household_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'household-files' and public.is_household_member(public.safe_uuid((storage.foldername(name))[1])));

-- ---------- defaults seeded for every new household -------------------

create or replace function public.seed_household_defaults(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into household_settings (household_id) values (p_household) on conflict do nothing;
  insert into bill_categories (household_id, name, icon, color, sort_order) values
    (p_household, 'Electricity (TNB)', 'zap', '#fbbf24', 1),
    (p_household, 'Water', 'droplets', '#60a5fa', 2),
    (p_household, 'Internet', 'wifi', '#a78bfa', 3),
    (p_household, 'Sewerage (IWK)', 'waves', '#34d399', 4),
    (p_household, 'Gas', 'flame', '#fb923c', 5),
    (p_household, 'Other utility', 'receipt', '#94a3b8', 6)
  on conflict do nothing;
  insert into expense_categories (household_id, name, icon, color, sort_order) values
    (p_household, 'Groceries', 'shopping-cart', '#34d399', 1),
    (p_household, 'Cleaning supplies', 'spray-can', '#60a5fa', 2),
    (p_household, 'Drinking water', 'glass-water', '#22d3ee', 3),
    (p_household, 'Household equipment', 'armchair', '#a78bfa', 4),
    (p_household, 'Repairs', 'wrench', '#fb923c', 5),
    (p_household, 'Food & takeaway', 'utensils', '#f472b6', 6),
    (p_household, 'Other', 'package', '#94a3b8', 7)
  on conflict do nothing;
end $$;
revoke execute on function public.seed_household_defaults(uuid) from public, anon, authenticated;
