-- =====================================================================
-- HomeBase · 0003 · Finance RPCs
-- Every financial write is one transaction inside a SECURITY DEFINER
-- function that checks membership, validates, locks and writes.
-- Amounts are NUMERIC(12,2); sen arithmetic uses bigint.
-- =====================================================================

-- ---------- money helpers ---------------------------------------------

create or replace function public.assert_money(p_amount numeric, p_label text default 'Amount', p_allow_zero boolean default false)
returns void language plpgsql immutable as $$
begin
  if p_amount is null then perform fail(p_label || ' is required.'); end if;
  if p_amount <> round(p_amount, 2) then perform fail(p_label || ' can have at most 2 decimal places.'); end if;
  if p_amount < 0 or (p_amount = 0 and not p_allow_zero) then perform fail(p_label || ' must be greater than zero.'); end if;
  if p_amount > 9999999999.99 then perform fail(p_label || ' is too large.'); end if;
end $$;

create or replace function public.rm(p_amount numeric) returns text
language sql immutable as $$ select 'RM ' || to_char(p_amount, 'FM999,999,999,990.00') $$;

create or replace function public.member_name(p_member uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(p.display_name, p.full_name, split_part(p.email, '@', 1))
  from household_members m join profiles p on p.id = m.user_id where m.id = p_member
$$;

-- ---------- split engine (mirrored by src/lib/finance/split.ts) --------
-- equal:      floor(total/n) each; leftover sen go one each to members in the given order.
-- percentage: p_values are basis points (100% = 10000), must sum to 10000;
--             largest-remainder method, ties broken by order.
-- custom:     p_values are amounts and must sum exactly to the total.

create or replace function public.compute_splits(p_total numeric, p_method text, p_members uuid[], p_values numeric[] default null)
returns table (member_id uuid, share_amount numeric(12,2), percent_bp int)
language plpgsql immutable as $$
declare
  n int := coalesce(array_length(p_members, 1), 0);
  v_total bigint;
  v_sum numeric;
begin
  perform assert_money(p_total, 'Total');
  v_total := (p_total * 100)::bigint;
  if n = 0 then perform fail('Choose at least one person to split with.'); end if;
  if (select count(distinct x) from unnest(p_members) x) <> n or array_position(p_members, null) is not null then
    perform fail('Each person can appear only once in a split.');
  end if;

  if p_method = 'equal' then
    return query
      select t.m, ((v_total / n + case when t.ord <= v_total % n then 1 else 0 end)::numeric / 100)::numeric(12,2), null::int
      from unnest(p_members) with ordinality as t(m, ord)
      order by t.ord;

  elsif p_method = 'percentage' then
    if coalesce(array_length(p_values, 1), 0) <> n then perform fail('Enter a percentage for each person.'); end if;
    if exists (select 1 from unnest(p_values) v where v is null or v < 0 or v <> trunc(v) or v > 10000) then
      perform fail('Percentages must be between 0% and 100% with at most 2 decimals.');
    end if;
    select sum(v) into v_sum from unnest(p_values) v;
    if v_sum <> 10000 then
      perform fail('Percentages must add up to 100% (currently ' || to_char(v_sum / 100, 'FM990.00') || '%).');
    end if;
    return query
      with v as (
        select t.m, t.bp::bigint as bp, t.ord from unnest(p_members, p_values) with ordinality as t(m, bp, ord)
      ), f as (
        select v.m, v.bp, v.ord, (v_total * v.bp) / 10000 as fl, (v_total * v.bp) % 10000 as r from v
      ), ranked as (
        select f.*, row_number() over (order by f.r desc, f.ord) as rn from f
      ), lo as (
        select v_total - sum(f.fl) as leftover from f
      )
      select ranked.m, ((ranked.fl + case when ranked.rn <= lo.leftover then 1 else 0 end)::numeric / 100)::numeric(12,2), ranked.bp::int
      from ranked cross join lo
      order by ranked.ord;

  elsif p_method = 'custom' then
    if coalesce(array_length(p_values, 1), 0) <> n then perform fail('Enter an amount for each person.'); end if;
    if exists (select 1 from unnest(p_values) v where v is null or v < 0 or v <> round(v, 2)) then
      perform fail('Custom amounts must be zero or more, with at most 2 decimals.');
    end if;
    select sum(v) into v_sum from unnest(p_values) v;
    if v_sum <> p_total then
      perform fail('Custom amounts add up to ' || rm(v_sum) || ' but the total is ' || rm(p_total) || '.');
    end if;
    return query
      select t.m, t.v::numeric(12,2), null::int
      from unnest(p_members, p_values) with ordinality as t(m, v, ord)
      order by t.ord;
  else
    perform fail('Unknown split method.');
  end if;
end $$;

create or replace function public.assert_split_members(p_household uuid, p_members uuid[]) returns void
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  foreach v in array coalesce(p_members, '{}'::uuid[]) loop
    perform assert_active_member(p_household, v, 'Everyone in the split');
  end loop;
end $$;

-- ---------- ledger internals ------------------------------------------

-- Serialise all money movement between one pair of members.
create or replace function public.lock_pair(p_household uuid, p_a uuid, p_b uuid) returns void
language sql as $$
  select pg_advisory_xact_lock(hashtextextended(p_household::text || ':' || least(p_a, p_b)::text || ':' || greatest(p_a, p_b)::text, 0))
$$;

create or replace function public.obligation_outstanding(p_obligation uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when o.reversed_at is not null then 0
              else o.amount - coalesce((select sum(a.amount) from transfer_allocations a where a.obligation_id = o.id), 0) end
  from obligations o where o.id = p_obligation
$$;

create or replace function public.pair_outstanding(p_household uuid, p_debtor uuid, p_creditor uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(o.amount - coalesce(a.allocated, 0)), 0)
  from obligations o
  left join (select obligation_id, sum(amount) allocated from transfer_allocations group by obligation_id) a on a.obligation_id = o.id
  where o.household_id = p_household and o.debtor_member_id = p_debtor and o.creditor_member_id = p_creditor
    and o.reversed_at is null
$$;

create or replace function public.transfer_unallocated(p_transfer uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when t.reversed_at is not null then 0
              else t.amount - coalesce((select sum(a.amount) from transfer_allocations a where a.transfer_id = t.id), 0) end
  from money_transfers t where t.id = p_transfer
$$;

create or replace function public.create_obligation(
  p_household uuid, p_source_type text, p_source_id uuid, p_split_id uuid,
  p_debtor uuid, p_creditor uuid, p_amount numeric, p_due date, p_description text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_amount <= 0 or p_debtor = p_creditor then return null; end if;
  insert into obligations (household_id, source_type, source_id, split_id, debtor_member_id, creditor_member_id,
                           amount, due_date, description, created_by)
  values (p_household, p_source_type, p_source_id, p_split_id, p_debtor, p_creditor, p_amount, p_due, p_description, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- Reverse one obligation and release any money already allocated to it.
-- The released money becomes unallocated credit on the original transfer.
create or replace function public.reverse_obligation(p_obligation uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_ob obligations%rowtype;
begin
  select * into v_ob from obligations where id = p_obligation for update;
  if not found or v_ob.reversed_at is not null then return; end if;
  perform lock_pair(v_ob.household_id, v_ob.debtor_member_id, v_ob.creditor_member_id);
  insert into transfer_allocations (household_id, transfer_id, obligation_id, amount, kind, created_by)
  select v_ob.household_id, a.transfer_id, a.obligation_id, -sum(a.amount), 'release', auth.uid()
  from transfer_allocations a where a.obligation_id = p_obligation
  group by a.transfer_id, a.obligation_id having sum(a.amount) > 0;
  update obligations set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason where id = p_obligation;
end $$;

create or replace function public.reverse_source_obligations(p_source_type text, p_source_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select id from obligations where source_type = p_source_type and source_id = p_source_id and reversed_at is null loop
    perform reverse_obligation(v, p_reason);
  end loop;
end $$;

-- Allocate p_amount of a transfer to the pair's outstanding obligations.
-- p_allocations: [{"obligation_id": uuid, "amount": "12.50"}, …] or null for oldest-first.
create or replace function public.allocate_transfer(p_transfer uuid, p_amount numeric, p_allocations jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  t money_transfers%rowtype;
  v_remaining numeric := p_amount;
  v_item jsonb;
  v_ob uuid;
  v_amt numeric;
  v_out numeric;
  r record;
begin
  select * into t from money_transfers where id = p_transfer;
  if p_allocations is not null and jsonb_typeof(p_allocations) = 'array' and jsonb_array_length(p_allocations) > 0 then
    if (select count(distinct x ->> 'obligation_id') from jsonb_array_elements(p_allocations) x) <> jsonb_array_length(p_allocations) then
      perform fail('Each item can be allocated only once per payment.');
    end if;
    for v_item in select * from jsonb_array_elements(p_allocations) loop
      v_ob := public.safe_uuid(v_item ->> 'obligation_id');
      v_amt := (v_item ->> 'amount')::numeric;
      perform assert_money(v_amt, 'Allocated amount');
      if not exists (
        select 1 from obligations where id = v_ob and household_id = t.household_id and reversed_at is null
          and debtor_member_id = t.from_member_id and creditor_member_id = t.to_member_id
      ) then
        perform fail('An allocated item does not belong to this payer and recipient.');
      end if;
      v_out := obligation_outstanding(v_ob);
      if v_amt > v_out then
        perform fail('Allocated ' || rm(v_amt) || ' but only ' || rm(v_out) || ' is outstanding on that item.');
      end if;
      insert into transfer_allocations (household_id, transfer_id, obligation_id, amount, kind, created_by)
      values (t.household_id, t.id, v_ob, v_amt, 'allocate', auth.uid());
      v_remaining := v_remaining - v_amt;
    end loop;
    if v_remaining <> 0 then
      perform fail('Allocations must add up to ' || rm(p_amount) || ' (difference ' || rm(abs(v_remaining)) || ').');
    end if;
  else
    for r in
      select o.id, o.amount - coalesce((select sum(a.amount) from transfer_allocations a where a.obligation_id = o.id), 0) as outstanding
      from obligations o
      where o.household_id = t.household_id and o.debtor_member_id = t.from_member_id and o.creditor_member_id = t.to_member_id
        and o.reversed_at is null
      order by o.due_date nulls last, o.created_at, o.id
    loop
      exit when v_remaining <= 0;
      continue when r.outstanding <= 0;
      v_amt := least(v_remaining, r.outstanding);
      insert into transfer_allocations (household_id, transfer_id, obligation_id, amount, kind, created_by)
      values (t.household_id, t.id, r.id, v_amt, 'allocate', auth.uid());
      v_remaining := v_remaining - v_amt;
    end loop;
    if v_remaining > 0 then
      perform fail('Not enough outstanding to allocate ' || rm(p_amount) || '.');
    end if;
  end if;
end $$;

-- Internal: insert a transfer (no permission checks) and allocate it.
create or replace function public.insert_transfer(
  p_household uuid, p_from uuid, p_to uuid, p_amount numeric, p_on date, p_method text,
  p_reference text, p_note text, p_allocations jsonb, p_key text, p_offset_group uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_out numeric;
begin
  perform lock_pair(p_household, p_from, p_to);
  v_out := pair_outstanding(p_household, p_from, p_to);
  if p_amount > v_out then
    if v_out = 0 then
      perform fail(member_name(p_from) || ' doesn''t owe ' || member_name(p_to) || ' anything right now.');
    end if;
    perform fail('That''s more than ' || member_name(p_from) || ' owes ' || member_name(p_to) || ' (' || rm(v_out) || ' outstanding). Overpayments aren''t allowed.');
  end if;
  insert into money_transfers (household_id, from_member_id, to_member_id, amount, transferred_on, method, reference, note,
                               offset_group, idempotency_key, created_by)
  values (p_household, p_from, p_to, p_amount, coalesce(p_on, current_date), coalesce(p_method, 'bank_transfer'),
          nullif(trim(p_reference), ''), nullif(trim(p_note), ''), p_offset_group, p_key, auth.uid())
  returning id into v_id;
  perform allocate_transfer(v_id, p_amount, p_allocations);
  return v_id;
end $$;

-- ---------- bills -----------------------------------------------------

create or replace function public.finalize_bill_payment(p_bill uuid, p_paid_by uuid, p_paid_on date, p_method text, p_reference text)
returns void language plpgsql security definer set search_path = public as $$
declare b bills%rowtype; s record;
begin
  select * into b from bills where id = p_bill for update;
  if b.status = 'paid' then perform fail('This bill is already marked as paid.'); end if;
  if b.status = 'void' then perform fail('This bill has been voided.'); end if;
  perform assert_active_member(b.household_id, p_paid_by, 'The person who paid');
  if p_paid_on is null then perform fail('Payment date is required.'); end if;
  update bills set status = 'paid', paid_by_member_id = p_paid_by, paid_on = p_paid_on,
                   payment_method = p_method, payment_reference = nullif(trim(p_reference), '')
  where id = p_bill;
  for s in select * from bill_splits where bill_id = p_bill and member_id <> p_paid_by and share_amount > 0 loop
    perform create_obligation(b.household_id, 'bill', b.id, s.id, s.member_id, p_paid_by, s.share_amount,
                              coalesce(b.due_date, p_paid_on), b.title);
  end loop;
end $$;

create or replace function public.write_bill_splits(p_bill uuid, p_method text, p_members uuid[], p_values numeric[])
returns void language plpgsql security definer set search_path = public as $$
declare b bills%rowtype;
begin
  select * into b from bills where id = p_bill;
  perform assert_split_members(b.household_id, p_members);
  delete from bill_splits where bill_id = p_bill;
  insert into bill_splits (household_id, bill_id, member_id, share_amount, percent_bp)
  select b.household_id, p_bill, c.member_id, c.share_amount, c.percent_bp
  from compute_splits(b.amount, p_method, p_members, p_values) c;
end $$;

create or replace function public.create_bill(
  p_household uuid, p_category uuid, p_title text, p_amount numeric, p_split_method text,
  p_members uuid[], p_values numeric[] default null,
  p_provider text default null, p_due_date date default null, p_billing_start date default null, p_billing_end date default null,
  p_notes text default null, p_paid_by uuid default null, p_paid_on date default null,
  p_payment_method text default null, p_payment_reference text default null, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  if p_idempotency_key is not null then
    select id into v_id from bills where household_id = p_household and idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;
  perform assert_money(p_amount, 'Bill amount');
  if not exists (select 1 from bill_categories where id = p_category and household_id = p_household) then
    perform fail('Choose a bill category.');
  end if;
  insert into bills (household_id, category_id, title, provider, amount, billing_start, billing_end, due_date,
                     split_method, notes, idempotency_key, created_by)
  values (p_household, p_category, trim(p_title), nullif(trim(p_provider), ''), p_amount, p_billing_start, p_billing_end,
          p_due_date, p_split_method, nullif(trim(p_notes), ''), p_idempotency_key, auth.uid())
  returning id into v_id;
  perform write_bill_splits(v_id, p_split_method, p_members, p_values);
  if p_paid_by is not null then
    perform finalize_bill_payment(v_id, p_paid_by, coalesce(p_paid_on, current_date), p_payment_method, p_payment_reference);
  end if;
  return v_id;
end $$;

create or replace function public.update_bill(
  p_bill uuid, p_category uuid, p_title text, p_amount numeric, p_split_method text,
  p_members uuid[], p_values numeric[] default null,
  p_provider text default null, p_due_date date default null, p_billing_start date default null, p_billing_end date default null,
  p_notes text default null
) returns void language plpgsql security definer set search_path = public as $$
declare b bills%rowtype;
begin
  select * into b from bills where id = p_bill for update;
  if not found then perform fail('Bill not found.', 'P0002'); end if;
  perform require_member(b.household_id);
  if b.status <> 'unpaid' then
    -- Paid bills: only descriptive fields may change.
    if p_amount is distinct from b.amount or p_split_method is distinct from b.split_method then
      perform fail('This bill has been paid, so its amount and split are final. Void it and record it again, or add an adjustment.');
    end if;
    update bills set title = trim(p_title), provider = nullif(trim(p_provider), ''), notes = nullif(trim(p_notes), ''),
                     category_id = p_category
    where id = p_bill;
    return;
  end if;
  perform assert_money(p_amount, 'Bill amount');
  if not exists (select 1 from bill_categories where id = p_category and household_id = b.household_id) then
    perform fail('Choose a bill category.');
  end if;
  update bills set category_id = p_category, title = trim(p_title), provider = nullif(trim(p_provider), ''), amount = p_amount,
                   billing_start = p_billing_start, billing_end = p_billing_end, due_date = p_due_date,
                   split_method = p_split_method, notes = nullif(trim(p_notes), '')
  where id = p_bill;
  perform write_bill_splits(p_bill, p_split_method, p_members, p_values);
end $$;

create or replace function public.mark_bill_paid(p_bill uuid, p_paid_by uuid, p_paid_on date, p_method text default null, p_reference text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_household uuid;
begin
  select household_id into v_household from bills where id = p_bill;
  if v_household is null then perform fail('Bill not found.', 'P0002'); end if;
  perform require_member(v_household);
  perform finalize_bill_payment(p_bill, p_paid_by, p_paid_on, p_method, p_reference);
end $$;

create or replace function public.void_bill(p_bill uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare b bills%rowtype;
begin
  select * into b from bills where id = p_bill for update;
  if not found then perform fail('Bill not found.', 'P0002'); end if;
  perform require_member(b.household_id);
  if b.status = 'void' then return; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason for voiding (at least 3 characters).'); end if;
  update bills set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_bill;
  perform reverse_source_obligations('bill', p_bill, 'Bill voided: ' || trim(p_reason));
end $$;

-- ---------- shared expenses -------------------------------------------

create or replace function public.record_expense(
  p_household uuid, p_category uuid, p_description text, p_amount numeric, p_spent_on date, p_paid_by uuid,
  p_split_method text, p_members uuid[], p_values numeric[] default null,
  p_merchant text default null, p_notes text default null, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; s record;
begin
  perform require_member(p_household);
  if p_idempotency_key is not null then
    select id into v_id from shared_expenses where household_id = p_household and idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;
  perform assert_money(p_amount, 'Amount');
  perform assert_active_member(p_household, p_paid_by, 'The person who paid');
  perform assert_split_members(p_household, p_members);
  if p_spent_on is null then perform fail('Date is required.'); end if;
  if not exists (select 1 from expense_categories where id = p_category and household_id = p_household) then
    perform fail('Choose a category.');
  end if;
  insert into shared_expenses (household_id, category_id, description, merchant, amount, spent_on, paid_by_member_id,
                               split_method, notes, idempotency_key, created_by)
  values (p_household, p_category, trim(p_description), nullif(trim(p_merchant), ''), p_amount, p_spent_on, p_paid_by,
          p_split_method, nullif(trim(p_notes), ''), p_idempotency_key, auth.uid())
  returning id into v_id;
  insert into expense_splits (household_id, expense_id, member_id, share_amount, percent_bp)
  select p_household, v_id, c.member_id, c.share_amount, c.percent_bp
  from compute_splits(p_amount, p_split_method, p_members, p_values) c;
  for s in select * from expense_splits where expense_id = v_id and member_id <> p_paid_by and share_amount > 0 loop
    perform create_obligation(p_household, 'expense', v_id, s.id, s.member_id, p_paid_by, s.share_amount, p_spent_on, trim(p_description));
  end loop;
  return v_id;
end $$;

create or replace function public.void_expense(p_expense uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare e shared_expenses%rowtype;
begin
  select * into e from shared_expenses where id = p_expense for update;
  if not found then perform fail('Expense not found.', 'P0002'); end if;
  perform require_member(e.household_id);
  if e.status = 'void' then return; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason for voiding (at least 3 characters).'); end if;
  update shared_expenses set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_expense;
  perform reverse_source_obligations('expense', p_expense, 'Expense voided: ' || trim(p_reason));
end $$;

create or replace function public.update_expense_notes(p_expense uuid, p_notes text) returns void
language plpgsql security definer set search_path = public as $$
declare v_household uuid;
begin
  select household_id into v_household from shared_expenses where id = p_expense;
  if v_household is null then perform fail('Expense not found.', 'P0002'); end if;
  perform require_member(v_household);
  update shared_expenses set notes = nullif(trim(p_notes), '') where id = p_expense;
end $$;

-- ---------- rent ------------------------------------------------------

create or replace function public.create_rent_period(
  p_household uuid, p_period_month date, p_total_rent numeric, p_due_date date, p_collector uuid,
  p_members uuid[], p_amounts numeric[], p_notes text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_month date := date_trunc('month', p_period_month)::date; c record; v_label text;
begin
  perform require_member(p_household);
  perform assert_money(p_total_rent, 'Total rent');
  perform assert_active_member(p_household, p_collector, 'The rent collector');
  perform assert_split_members(p_household, p_members);
  if p_due_date is null then perform fail('Due date is required.'); end if;
  if exists (select 1 from rent_periods where household_id = p_household and period_month = v_month and voided_at is null) then
    perform fail('Rent for ' || to_char(v_month, 'FMMonth YYYY') || ' has already been set up.');
  end if;
  insert into rent_periods (household_id, period_month, total_rent, due_date, collector_member_id, notes, created_by)
  values (p_household, v_month, p_total_rent, p_due_date, p_collector, nullif(trim(p_notes), ''), auth.uid())
  returning id into v_id;
  -- Snapshot: contributions are copied now, so later changes to defaults never rewrite history.
  insert into rent_contributions (household_id, rent_period_id, member_id, amount, created_by)
  select p_household, v_id, s.member_id, s.share_amount, auth.uid()
  from compute_splits(p_total_rent, 'custom', p_members, p_amounts) s;
  v_label := 'Rent ' || to_char(v_month, 'FMMonth YYYY');
  for c in select * from rent_contributions where rent_period_id = v_id and member_id <> p_collector and amount > 0 loop
    perform create_obligation(p_household, 'rent', v_id, c.id, c.member_id, p_collector, c.amount, p_due_date, v_label);
  end loop;
  return v_id;
end $$;

create or replace function public.void_rent_period(p_period uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare rp rent_periods%rowtype;
begin
  select * into rp from rent_periods where id = p_period for update;
  if not found then perform fail('Rent period not found.', 'P0002'); end if;
  perform require_member(rp.household_id);
  if rp.voided_at is not null then return; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason for voiding (at least 3 characters).'); end if;
  if exists (select 1 from rent_payments where rent_period_id = p_period and voided_at is null) then
    perform fail('Void the landlord payments for this month first.');
  end if;
  update rent_periods set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_period;
  perform reverse_source_obligations('rent', p_period, 'Rent period voided: ' || trim(p_reason));
end $$;

create or replace function public.record_rent_payment(
  p_period uuid, p_paid_by uuid, p_amount numeric, p_paid_on date,
  p_method text default 'bank_transfer', p_reference text default null, p_notes text default null, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  rp rent_periods%rowtype;
  v_id uuid;
  v_paid numeric;
  v_fronted uuid;
  v_contrib uuid;
  v_offset numeric;
  v_group uuid;
begin
  select * into rp from rent_periods where id = p_period for update;
  if not found then perform fail('Rent period not found.', 'P0002'); end if;
  perform require_member(rp.household_id);
  if p_idempotency_key is not null then
    select id into v_id from rent_payments where household_id = rp.household_id and idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;
  if rp.voided_at is not null then perform fail('This rent period has been voided.'); end if;
  perform assert_money(p_amount, 'Amount');
  perform assert_active_member(rp.household_id, p_paid_by, 'The person who paid the landlord');
  if p_paid_on is null then perform fail('Payment date is required.'); end if;
  select coalesce(sum(amount), 0) into v_paid from rent_payments where rent_period_id = p_period and voided_at is null;
  if v_paid + p_amount > rp.total_rent then
    perform fail('That would pay the landlord more than the total rent (' || rm(rp.total_rent - v_paid) || ' remaining).');
  end if;
  insert into rent_payments (household_id, rent_period_id, paid_by_member_id, amount, paid_on, method, reference, notes,
                             idempotency_key, created_by)
  values (rp.household_id, p_period, p_paid_by, p_amount, p_paid_on, coalesce(p_method, 'bank_transfer'),
          nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), p_idempotency_key, auth.uid())
  returning id into v_id;

  -- A non-collector paying the landlord directly has fronted money on the collector's behalf.
  if p_paid_by <> rp.collector_member_id then
    v_fronted := create_obligation(rp.household_id, 'rent_fronted', v_id, null, rp.collector_member_id, p_paid_by, p_amount,
                                   p_paid_on, 'Paid landlord directly · Rent ' || to_char(rp.period_month, 'FMMonth YYYY'));
    -- Net it against the payer's own contribution for this month, so their share shows as paid.
    select o.id into v_contrib from obligations o
     where o.source_type = 'rent' and o.source_id = p_period and o.debtor_member_id = p_paid_by and o.reversed_at is null;
    if v_contrib is not null then
      v_offset := least(obligation_outstanding(v_contrib), p_amount);
      if v_offset > 0 then
        v_group := gen_random_uuid();
        perform insert_transfer(rp.household_id, p_paid_by, rp.collector_member_id, v_offset, p_paid_on, 'offset', null,
          'Auto-offset: paid landlord directly', jsonb_build_array(jsonb_build_object('obligation_id', v_contrib, 'amount', v_offset)), null, v_group);
        perform insert_transfer(rp.household_id, rp.collector_member_id, p_paid_by, v_offset, p_paid_on, 'offset', null,
          'Auto-offset: paid landlord directly', jsonb_build_array(jsonb_build_object('obligation_id', v_fronted, 'amount', v_offset)), null, v_group);
      end if;
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.void_rent_payment(p_payment uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare p rent_payments%rowtype; v_group uuid;
begin
  select * into p from rent_payments where id = p_payment for update;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  perform require_member(p.household_id);
  if p.voided_at is not null then return; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason for voiding (at least 3 characters).'); end if;
  update rent_payments set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_payment;
  -- Undo the automatic offset first (re-opens the payer's contribution), then the fronted obligation.
  for v_group in
    select distinct t.offset_group from money_transfers t
    join transfer_allocations a on a.transfer_id = t.id
    join obligations o on o.id = a.obligation_id
    where o.source_type = 'rent_fronted' and o.source_id = p_payment and t.offset_group is not null and t.reversed_at is null
  loop
    perform reverse_transfer_group(v_group, 'Landlord payment voided');
  end loop;
  perform reverse_source_obligations('rent_fronted', p_payment, 'Landlord payment voided: ' || trim(p_reason));
end $$;

-- ---------- reimbursements --------------------------------------------

create or replace function public.record_transfer(
  p_household uuid, p_from uuid, p_to uuid, p_amount numeric, p_transferred_on date default null,
  p_method text default 'bank_transfer', p_reference text default null, p_note text default null,
  p_allocations jsonb default null, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_existing money_transfers%rowtype;
begin
  v_me := require_member(p_household);
  if p_idempotency_key is not null then
    select * into v_existing from money_transfers where household_id = p_household and idempotency_key = p_idempotency_key;
    if found then
      if v_existing.from_member_id <> p_from or v_existing.to_member_id <> p_to or v_existing.amount <> p_amount then
        perform fail('This request was already used for a different payment. Refresh and try again.');
      end if;
      return v_existing.id;
    end if;
  end if;
  if p_from is null or p_to is null or p_from = p_to then perform fail('Choose two different people.'); end if;
  if not exists (select 1 from household_members where id = p_from and household_id = p_household)
     or not exists (select 1 from household_members where id = p_to and household_id = p_household) then
    perform fail('Both people must belong to this household.');
  end if;
  if v_me not in (p_from, p_to) and not is_household_owner(p_household) then
    perform fail('Only the payer, the recipient or the household owner can record this repayment.', '42501');
  end if;
  if p_method = 'offset' then perform fail('Use "Net off" to offset mutual debts.'); end if;
  perform assert_money(p_amount, 'Amount');
  return insert_transfer(p_household, p_from, p_to, p_amount, p_transferred_on, p_method, p_reference, p_note,
                         p_allocations, p_idempotency_key, null);
end $$;

-- Apply money freed by a voided item (unallocated credit) to other outstanding items.
create or replace function public.apply_transfer_credit(p_transfer uuid, p_allocations jsonb default null)
returns numeric language plpgsql security definer set search_path = public as $$
declare t money_transfers%rowtype; v_unalloc numeric; v_out numeric; v_amt numeric;
begin
  select * into t from money_transfers where id = p_transfer for update;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  perform require_member(t.household_id);
  if t.reversed_at is not null then perform fail('This payment has been reversed.'); end if;
  perform lock_pair(t.household_id, t.from_member_id, t.to_member_id);
  v_unalloc := transfer_unallocated(p_transfer);
  if v_unalloc <= 0 then perform fail('This payment is already fully applied.'); end if;
  if p_allocations is not null and jsonb_array_length(p_allocations) > 0 then
    select sum((x ->> 'amount')::numeric) into v_amt from jsonb_array_elements(p_allocations) x;
    if v_amt > v_unalloc then perform fail('Only ' || rm(v_unalloc) || ' is available to apply.'); end if;
  else
    v_out := pair_outstanding(t.household_id, t.from_member_id, t.to_member_id);
    if v_out <= 0 then perform fail('There is nothing outstanding to apply this credit to yet.'); end if;
    v_amt := least(v_unalloc, v_out);
  end if;
  perform allocate_transfer(p_transfer, v_amt, p_allocations);
  return v_amt;
end $$;

create or replace function public.reverse_transfer_group(p_group uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select id from money_transfers where offset_group = p_group and reversed_at is null loop
    perform reverse_transfer_internal(v, p_reason);
  end loop;
end $$;

create or replace function public.reverse_transfer_internal(p_transfer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare t money_transfers%rowtype;
begin
  select * into t from money_transfers where id = p_transfer for update;
  if t.reversed_at is not null then return; end if;
  perform lock_pair(t.household_id, t.from_member_id, t.to_member_id);
  insert into transfer_allocations (household_id, transfer_id, obligation_id, amount, kind, created_by)
  select t.household_id, a.transfer_id, a.obligation_id, -sum(a.amount), 'release', auth.uid()
  from transfer_allocations a where a.transfer_id = p_transfer
  group by a.transfer_id, a.obligation_id having sum(a.amount) > 0;
  update money_transfers set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason where id = p_transfer;
end $$;

create or replace function public.reverse_transfer(p_transfer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare t money_transfers%rowtype; v_me uuid;
begin
  select * into t from money_transfers where id = p_transfer;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  v_me := require_member(t.household_id);
  if v_me not in (t.from_member_id, t.to_member_id) and not is_household_owner(t.household_id) then
    perform fail('Only the payer, the recipient or the household owner can reverse this repayment.', '42501');
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason (at least 3 characters).'); end if;
  if t.offset_group is not null then
    perform reverse_transfer_group(t.offset_group, trim(p_reason));
  else
    perform reverse_transfer_internal(p_transfer, trim(p_reason));
  end if;
end $$;

-- Cancel out debts in both directions between two members without moving money.
create or replace function public.net_off_pair(p_household uuid, p_a uuid, p_b uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_x numeric; v_group uuid := gen_random_uuid();
begin
  perform require_member(p_household);
  if p_a = p_b then perform fail('Choose two different people.'); end if;
  perform lock_pair(p_household, p_a, p_b);
  v_x := least(pair_outstanding(p_household, p_a, p_b), pair_outstanding(p_household, p_b, p_a));
  if v_x <= 0 then perform fail('There are no debts in both directions to net off.'); end if;
  perform insert_transfer(p_household, p_a, p_b, v_x, current_date, 'offset', null, 'Netted off mutual debts', null, null, v_group);
  perform insert_transfer(p_household, p_b, p_a, v_x, current_date, 'offset', null, 'Netted off mutual debts', null, null, v_group);
  return v_x;
end $$;

-- ---------- adjustments -----------------------------------------------

create or replace function public.record_adjustment(
  p_household uuid, p_debtor uuid, p_creditor uuid, p_amount numeric, p_reason text, p_adjusted_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ob uuid;
begin
  perform require_member(p_household);
  perform assert_money(p_amount, 'Amount');
  perform assert_active_member(p_household, p_debtor, 'The person who owes');
  perform assert_active_member(p_household, p_creditor, 'The person who is owed');
  if p_debtor = p_creditor then perform fail('Choose two different people.'); end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason for the adjustment (at least 3 characters).'); end if;
  insert into financial_adjustments (household_id, debtor_member_id, creditor_member_id, amount, reason, adjusted_on, created_by)
  values (p_household, p_debtor, p_creditor, p_amount, trim(p_reason), coalesce(p_adjusted_on, current_date), auth.uid())
  returning id into v_id;
  v_ob := create_obligation(p_household, 'adjustment', v_id, null, p_debtor, p_creditor, p_amount,
                            coalesce(p_adjusted_on, current_date), 'Adjustment: ' || trim(p_reason));
  update financial_adjustments set obligation_id = v_ob where id = v_id;
  return v_id;
end $$;

create or replace function public.reverse_adjustment(p_adjustment uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a financial_adjustments%rowtype;
begin
  select * into a from financial_adjustments where id = p_adjustment for update;
  if not found then perform fail('Adjustment not found.', 'P0002'); end if;
  perform require_member(a.household_id);
  if a.reversed_at is not null then return; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then perform fail('Give a reason (at least 3 characters).'); end if;
  update financial_adjustments set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = trim(p_reason) where id = p_adjustment;
  perform reverse_obligation(a.obligation_id, 'Adjustment reversed: ' || trim(p_reason));
end $$;

-- ---------- optional debt simplification ------------------------------
-- Replaces everyone's outstanding items with the fewest possible debts,
-- without changing anyone's net position:
--   1. every outstanding pair is offset with non-cash 'offset' transfers;
--   2. new 'simplified' obligations are created from the greedy
--      largest-debtor ↔ largest-creditor matching of gross outstanding nets.
-- Fully reversible with undo_simplification(group).

create or replace function public.simplify_debts(p_household uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_group uuid := gen_random_uuid();
  r record;
  d record;
  c record;
  v_x numeric;
  v_created int := 0;
begin
  perform require_member(p_household);
  perform pg_advisory_xact_lock(hashtextextended('simplify:' || p_household::text, 0));

  drop table if exists _nets;
  create temp table _nets on commit drop as
  select m.id as member_id,
         coalesce((select sum(o.outstanding) from v_obligations o where o.creditor_member_id = m.id and o.household_id = p_household), 0)
       - coalesce((select sum(o.outstanding) from v_obligations o where o.debtor_member_id = m.id and o.household_id = p_household), 0) as net,
         m.sort_order
  from household_members m where m.household_id = p_household;

  if not exists (select 1 from _nets where net <> 0) then
    perform fail('Nobody owes anything right now — nothing to simplify.');
  end if;

  -- 1. Offset every outstanding pair (cancels existing items, nets unchanged).
  for r in
    select debtor_member_id as a, creditor_member_id as b, sum(outstanding) as amt
    from v_obligations where household_id = p_household and outstanding > 0
    group by debtor_member_id, creditor_member_id
  loop
    perform insert_transfer(p_household, r.a, r.b, r.amt, current_date, 'offset', null, 'Debts simplified', null, null, v_group);
  end loop;

  -- 2. Greedy matching: largest debtor pays largest creditor.
  loop
    select member_id, -net as amt into d from _nets where net < 0 order by net, sort_order limit 1;
    select member_id, net as amt into c from _nets where net > 0 order by net desc, sort_order limit 1;
    exit when d.member_id is null or c.member_id is null;
    v_x := least(d.amt, c.amt);
    perform create_obligation(p_household, 'simplified', v_group, null, d.member_id, c.member_id, v_x, current_date, 'Simplified balance');
    update _nets set net = net + v_x where member_id = d.member_id;
    update _nets set net = net - v_x where member_id = c.member_id;
    v_created := v_created + 1;
    d := null; c := null;
  end loop;
  return v_group;
end $$;

create or replace function public.undo_simplification(p_group uuid, p_reason text default 'Simplification undone')
returns void language plpgsql security definer set search_path = public as $$
declare v_household uuid; v uuid;
begin
  select household_id into v_household from obligations where source_type = 'simplified' and source_id = p_group limit 1;
  if v_household is null then
    select household_id into v_household from money_transfers where offset_group = p_group limit 1;
  end if;
  if v_household is null then perform fail('Simplification not found.', 'P0002'); end if;
  perform require_member(v_household);
  for v in select id from obligations where source_type = 'simplified' and source_id = p_group and reversed_at is null loop
    perform reverse_obligation(v, p_reason);
  end loop;
  perform reverse_transfer_group(p_group, p_reason);
end $$;

-- ---------- grants ----------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_household_member(uuid), public.is_household_owner(uuid), public.shares_household_with(uuid), public.safe_uuid(text),
  public.create_household(text, text), public.create_invitation(uuid, text, int), public.revoke_invitation(uuid),
  public.invitation_preview(text), public.accept_invitation(text), public.update_member(uuid, numeric, int, text),
  public.remove_member(uuid), public.leave_household(uuid), public.transfer_ownership(uuid, uuid), public.delete_household(uuid, text),
  public.compute_splits(numeric, text, uuid[], numeric[]), public.assert_money(numeric, text, boolean), public.rm(numeric), public.fail(text, text),
  public.create_bill(uuid, uuid, text, numeric, text, uuid[], numeric[], text, date, date, date, text, uuid, date, text, text, text),
  public.update_bill(uuid, uuid, text, numeric, text, uuid[], numeric[], text, date, date, date, text),
  public.mark_bill_paid(uuid, uuid, date, text, text), public.void_bill(uuid, text),
  public.record_expense(uuid, uuid, text, numeric, date, uuid, text, uuid[], numeric[], text, text, text),
  public.void_expense(uuid, text), public.update_expense_notes(uuid, text),
  public.create_rent_period(uuid, date, numeric, date, uuid, uuid[], numeric[], text), public.void_rent_period(uuid, text),
  public.record_rent_payment(uuid, uuid, numeric, date, text, text, text, text), public.void_rent_payment(uuid, text),
  public.record_transfer(uuid, uuid, uuid, numeric, date, text, text, text, jsonb, text),
  public.apply_transfer_credit(uuid, jsonb), public.reverse_transfer(uuid, text), public.net_off_pair(uuid, uuid, uuid),
  public.record_adjustment(uuid, uuid, uuid, numeric, text, date), public.reverse_adjustment(uuid, text),
  public.simplify_debts(uuid), public.undo_simplification(uuid, text)
  to authenticated;
grant execute on function public.invitation_preview(text) to anon;
