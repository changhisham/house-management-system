-- =====================================================================
-- HomeBase · Phase 5: inventory, documents, reports
--
-- Reports read from two views built only from costs (bills, shared
-- expenses, rent). Repayments, net-offs and debt simplification live in
-- money_transfers / obligations and never appear here, so a report can
-- never count the same ringgit twice.
-- =====================================================================

-- ---------- inventory ---------------------------------------------------

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  category text not null default 'other' check (category in ('kitchen', 'appliance', 'furniture', 'electronics', 'cleaning', 'bathroom', 'decor', 'other')),
  ownership text not null default 'shared' check (ownership in ('shared', 'personal', 'landlord')),
  owner_member_id uuid references public.household_members (id) on delete set null,
  quantity int not null default 1 check (quantity between 1 and 999),
  condition text not null default 'good' check (condition in ('new', 'good', 'fair', 'poor', 'broken')),
  location text check (location is null or char_length(location) <= 80),
  purchase_date date,
  purchase_price numeric(12, 2) check (purchase_price is null or purchase_price >= 0),
  purchased_from text check (purchased_from is null or char_length(purchased_from) <= 120),
  warranty_until date,
  serial_number text check (serial_number is null or char_length(serial_number) <= 80),
  notes text check (notes is null or char_length(notes) <= 2000),
  expense_id uuid references public.shared_expenses (id) on delete set null,
  status text not null default 'in_use' check (status in ('in_use', 'disposed')),
  disposed_at timestamptz,
  disposal_note text check (disposal_note is null or char_length(disposal_note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_disposed check ((status = 'disposed') = (disposed_at is not null)),
  constraint inventory_personal_owner check (ownership = 'personal' or owner_member_id is null)
);
create index inventory_household on public.inventory_items (household_id, status);
create trigger inventory_items_updated before update on public.inventory_items for each row execute function public.set_updated_at();

alter table public.inventory_items enable row level security;
revoke all on public.inventory_items from anon, authenticated;
grant select on public.inventory_items to authenticated;
create policy inventory_items_select on public.inventory_items for select to authenticated using (public.is_household_member(household_id));
create trigger inventory_items_audit after insert or update or delete on public.inventory_items for each row execute function public.log_activity();

alter table public.maintenance_issues
  add column inventory_item_id uuid references public.inventory_items (id) on delete set null;
create index maintenance_inventory on public.maintenance_issues (inventory_item_id) where inventory_item_id is not null;

create or replace function public.validate_inventory(
  p_household uuid, p_name text, p_category text, p_ownership text, p_owner uuid, p_quantity int, p_condition text,
  p_location text, p_purchase_date date, p_price numeric, p_from text, p_warranty date, p_serial text, p_notes text, p_expense uuid
) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_name is null or char_length(trim(p_name)) = 0 then perform fail('Name the item.'); end if;
  if char_length(p_name) > 120 then perform fail('Keep the name under 120 characters.'); end if;
  if p_category not in ('kitchen', 'appliance', 'furniture', 'electronics', 'cleaning', 'bathroom', 'decor', 'other') then perform fail('Unknown category.'); end if;
  if p_ownership not in ('shared', 'personal', 'landlord') then perform fail('Choose who owns it.'); end if;
  if p_ownership = 'personal' then
    perform assert_active_member(p_household, p_owner, 'The owner');
  elsif p_owner is not null then
    perform fail('Only personal items have an individual owner.');
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 999 then perform fail('Quantity must be 1 to 999.'); end if;
  if p_condition not in ('new', 'good', 'fair', 'poor', 'broken') then perform fail('Unknown condition.'); end if;
  if p_location is not null and char_length(p_location) > 80 then perform fail('Keep the location short.'); end if;
  if p_price is not null and (p_price < 0 or p_price <> round(p_price, 2)) then perform fail('Enter a valid price.'); end if;
  if p_purchase_date is not null and p_purchase_date > current_date then perform fail('The purchase date can’t be in the future.'); end if;
  if p_warranty is not null and p_purchase_date is not null and p_warranty < p_purchase_date then perform fail('The warranty can’t end before the purchase date.'); end if;
  if p_from is not null and char_length(p_from) > 120 then perform fail('Keep the shop name short.'); end if;
  if p_serial is not null and char_length(p_serial) > 80 then perform fail('Keep the serial number short.'); end if;
  if p_notes is not null and char_length(p_notes) > 2000 then perform fail('Keep the notes under 2000 characters.'); end if;
  if p_expense is not null and not exists (select 1 from shared_expenses where id = p_expense and household_id = p_household and status = 'recorded') then
    perform fail('That shared expense doesn’t exist or was voided.');
  end if;
end $$;

create or replace function public.add_inventory_item(
  p_household uuid, p_name text, p_category text default 'other', p_ownership text default 'shared', p_owner uuid default null,
  p_quantity int default 1, p_condition text default 'good', p_location text default null, p_purchase_date date default null,
  p_purchase_price numeric default null, p_purchased_from text default null, p_warranty_until date default null,
  p_serial_number text default null, p_notes text default null, p_expense uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_inventory(p_household, p_name, p_category, p_ownership, p_owner, p_quantity, p_condition, nullif(trim(p_location), ''),
                             p_purchase_date, p_purchase_price, nullif(trim(p_purchased_from), ''), p_warranty_until, nullif(trim(p_serial_number), ''), nullif(trim(p_notes), ''), p_expense);
  insert into inventory_items (household_id, name, category, ownership, owner_member_id, quantity, condition, location, purchase_date,
                               purchase_price, purchased_from, warranty_until, serial_number, notes, expense_id, created_by)
  values (p_household, trim(p_name), p_category, p_ownership, p_owner, p_quantity, p_condition, nullif(trim(p_location), ''), p_purchase_date,
          p_purchase_price, nullif(trim(p_purchased_from), ''), p_warranty_until, nullif(trim(p_serial_number), ''), nullif(trim(p_notes), ''), p_expense, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_inventory_item(
  p_item uuid, p_name text, p_category text default 'other', p_ownership text default 'shared', p_owner uuid default null,
  p_quantity int default 1, p_condition text default 'good', p_location text default null, p_purchase_date date default null,
  p_purchase_price numeric default null, p_purchased_from text default null, p_warranty_until date default null,
  p_serial_number text default null, p_notes text default null, p_expense uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare it inventory_items%rowtype;
begin
  select * into it from inventory_items where id = p_item for update;
  if not found then perform fail('Item not found.', 'P0002'); end if;
  perform require_member(it.household_id);
  -- A linked expense that has since been voided may stay linked; a new link must be live.
  perform validate_inventory(it.household_id, p_name, p_category, p_ownership, p_owner, p_quantity, p_condition, nullif(trim(p_location), ''),
                             p_purchase_date, p_purchase_price, nullif(trim(p_purchased_from), ''), p_warranty_until, nullif(trim(p_serial_number), ''), nullif(trim(p_notes), ''),
                             case when p_expense is distinct from it.expense_id then p_expense end);
  update inventory_items set name = trim(p_name), category = p_category, ownership = p_ownership, owner_member_id = p_owner, quantity = p_quantity,
    condition = p_condition, location = nullif(trim(p_location), ''), purchase_date = p_purchase_date, purchase_price = p_purchase_price,
    purchased_from = nullif(trim(p_purchased_from), ''), warranty_until = p_warranty_until, serial_number = nullif(trim(p_serial_number), ''),
    notes = nullif(trim(p_notes), ''), expense_id = p_expense
  where id = p_item;
end $$;

create or replace function public.set_item_disposed(p_item uuid, p_disposed boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare it inventory_items%rowtype;
begin
  select * into it from inventory_items where id = p_item for update;
  if not found then perform fail('Item not found.', 'P0002'); end if;
  perform require_member(it.household_id);
  if p_note is not null and char_length(p_note) > 500 then perform fail('Keep the note under 500 characters.'); end if;
  if p_disposed = (it.status = 'disposed') then return; end if;
  update inventory_items set status = case when p_disposed then 'disposed' else 'in_use' end,
    disposed_at = case when p_disposed then now() end,
    disposal_note = case when p_disposed then nullif(trim(p_note), '') end
  where id = p_item;
end $$;

create or replace function public.delete_inventory_item(p_item uuid)
returns void language plpgsql security definer set search_path = public as $$
declare it inventory_items%rowtype;
begin
  select * into it from inventory_items where id = p_item for update;
  if not found then perform fail('Item not found.', 'P0002'); end if;
  perform require_member(it.household_id);
  if it.created_by is distinct from auth.uid() and not is_household_owner(it.household_id) then
    perform fail('Only whoever added it, or the owner, can delete it. Mark it as gone instead.', '42501');
  end if;
  update documents set deleted_at = now() where entity_type = 'inventory' and entity_id = p_item and deleted_at is null;
  delete from inventory_items where id = p_item;
end $$;

-- Report a repair for an item; the issue remembers which item it was.
create or replace function public.report_item_issue(
  p_item uuid, p_title text, p_category text default 'appliance', p_description text default null,
  p_priority text default 'medium', p_responsibility text default 'undecided'
) returns uuid language plpgsql security definer set search_path = public as $$
declare it inventory_items%rowtype; v_id uuid;
begin
  select * into it from inventory_items where id = p_item;
  if not found then perform fail('Item not found.', 'P0002'); end if;
  v_id := report_issue(it.household_id, p_title, p_description, p_category, it.location, p_priority, p_responsibility, null);
  update maintenance_issues set inventory_item_id = p_item where id = v_id;
  return v_id;
end $$;

-- ---------- documents: expiry, notes, and who may delete ----------------

alter table public.documents
  add column expires_on date,
  add column notes text check (notes is null or char_length(notes) <= 1000);
grant insert (expires_on, notes), update (expires_on, notes) on public.documents to authenticated;

-- Anyone in the house can rename or recategorise a file; only the uploader or the owner can remove it.
drop policy documents_update on public.documents;
create policy documents_update on public.documents for update to authenticated
  using (public.is_household_member(household_id) and deleted_at is null)
  with check (public.is_household_member(household_id) and (deleted_at is null or uploaded_by = auth.uid() or public.is_household_owner(household_id)));

-- ---------- report views (costs only; never transfers) --------------------

-- One row per cost, dated like v_monthly_spending.
create view public.v_cost_lines with (security_invoker = true) as
select b.household_id, 'bill'::text as kind, b.id as source_id, b.title, c.name as category_name, c.color as category_color,
       coalesce(b.paid_on, b.due_date, b.created_at::date) as spent_on, b.amount
from public.bills b join public.bill_categories c on c.id = b.category_id
where b.status <> 'void'
union all
select e.household_id, 'expense', e.id, e.description, c.name, c.color, e.spent_on, e.amount
from public.shared_expenses e join public.expense_categories c on c.id = e.category_id
where e.status = 'recorded'
union all
select r.household_id, 'rent', r.id, 'Rent', 'Rent', '#60a5fa', r.period_month, r.total_rent
from public.rent_periods r
where r.voided_at is null;

-- Each person's share of every cost, and what they paid upfront, on the cost's date.
create view public.v_member_costs with (security_invoker = true) as
select b.household_id, s.member_id, 'bill'::text as kind, b.id as source_id, coalesce(b.paid_on, b.due_date, b.created_at::date) as spent_on,
       s.share_amount as share, 0::numeric(12, 2) as paid
from public.bill_splits s join public.bills b on b.id = s.bill_id
where b.status <> 'void'
union all
select b.household_id, b.paid_by_member_id, 'bill', b.id, coalesce(b.paid_on, b.due_date, b.created_at::date), 0, b.amount
from public.bills b
where b.status = 'paid'
union all
select e.household_id, s.member_id, 'expense', e.id, e.spent_on, s.share_amount, 0
from public.expense_splits s join public.shared_expenses e on e.id = s.expense_id
where e.status = 'recorded'
union all
select e.household_id, e.paid_by_member_id, 'expense', e.id, e.spent_on, 0, e.amount
from public.shared_expenses e
where e.status = 'recorded'
union all
select r.household_id, c.member_id, 'rent', r.id, r.period_month, c.amount, 0
from public.rent_contributions c join public.rent_periods r on r.id = c.rent_period_id
where r.voided_at is null
union all
select r.household_id, p.paid_by_member_id, 'rent', r.id, r.period_month, 0, p.amount
from public.rent_payments p join public.rent_periods r on r.id = p.rent_period_id
where r.voided_at is null and p.voided_at is null;

grant select on public.v_cost_lines, public.v_member_costs to authenticated;

-- ---------- grants (this migration's functions only) ---------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'validate_inventory', 'add_inventory_item', 'update_inventory_item', 'set_item_disposed', 'delete_inventory_item', 'report_item_issue')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.add_inventory_item(uuid, text, text, text, uuid, int, text, text, date, numeric, text, date, text, text, uuid),
  public.update_inventory_item(uuid, text, text, text, uuid, int, text, text, date, numeric, text, date, text, text, uuid),
  public.set_item_disposed(uuid, boolean, text),
  public.delete_inventory_item(uuid),
  public.report_item_issue(uuid, text, text, text, text, text)
to authenticated;
