-- =====================================================================
-- HomeBase · 0004 · Financial operations
-- All ledger writes happen here, inside a single transaction per call.
-- Every function: checks permission server-side, locks the occupant /
-- bill row to serialize concurrent operations, validates amounts using
-- NUMERIC arithmetic, and records an audit reason.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Money helpers
-- ---------------------------------------------------------------------
create or replace function public._assert_money(p_amount numeric, p_label text, p_allow_zero boolean default false)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_amount is null then
    raise exception '% is required.', p_label using errcode = '22023';
  end if;
  if p_amount <> round(p_amount, 2) then
    raise exception '% must have at most 2 decimal places.', p_label using errcode = '22023';
  end if;
  if p_amount < 0 or (p_amount = 0 and not p_allow_zero) then
    raise exception '% must be greater than zero.', p_label using errcode = '22023';
  end if;
  if p_amount > 9999999999.99 then
    raise exception '% is too large.', p_label using errcode = '22023';
  end if;
end;
$$;

create or replace function public._set_reason(p_reason text)
returns void language sql set search_path = '' as $$
  select set_config('homebase.audit_reason', coalesce(p_reason, ''), true);
$$;

-- Outstanding on a finalized bill allocation line
create or replace function public.line_outstanding(p_line_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select l.amount
       + coalesce((select sum(a.amount) from public.financial_adjustments a where a.allocation_line_id = l.id), 0)
       - coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.allocation_line_id = l.id), 0)
       + coalesce((select sum(c.amount) from public.credit_balances c
                   where c.allocation_line_id = l.id and c.entry_type = 'applied'), 0)
  from public.bill_allocation_lines l where l.id = p_line_id;
$$;

-- Outstanding on a standalone charge
create or replace function public.charge_outstanding(p_adjustment_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select a.amount
       - coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.adjustment_id = a.id), 0)
       + coalesce((select sum(c.amount) from public.credit_balances c
                   where c.adjustment_id = a.id and c.entry_type = 'applied'), 0)
  from public.financial_adjustments a
  where a.id = p_adjustment_id and a.allocation_line_id is null;
$$;

create or replace function public.occupant_credit(p_occupant_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.credit_balances where occupant_id = p_occupant_id;
$$;

-- Lock an occupant (serializes all money movement for that occupant)
create or replace function public._lock_occupant(p_occupant_id uuid)
returns uuid language plpgsql set search_path = '' as $$
declare v_property uuid;
begin
  select property_id into v_property from public.occupants where id = p_occupant_id for update;
  if v_property is null then
    raise exception 'Occupant not found.' using errcode = 'P0002';
  end if;
  return v_property;
end;
$$;

-- Validate a list of receivable targets for an occupant. Returns the
-- normalized list as rows; raises on any violation.
--   p_targets: [{"allocation_line_id": uuid} | {"adjustment_id": uuid}, "amount": "12.34"]
create or replace function public._validate_targets(p_occupant_id uuid, p_targets jsonb)
returns table (allocation_line_id uuid, adjustment_id uuid, amount numeric)
language plpgsql set search_path = '' as $$
declare
  t jsonb;
  v_line uuid;
  v_adj uuid;
  v_amount numeric;
  v_outstanding numeric;
  v_seen text[] := '{}';
  v_key text;
begin
  if p_targets is null or jsonb_typeof(p_targets) <> 'array' then
    raise exception 'Allocations must be an array.' using errcode = '22023';
  end if;

  for t in select * from jsonb_array_elements(p_targets) loop
    v_line := nullif(t ->> 'allocation_line_id', '')::uuid;
    v_adj  := nullif(t ->> 'adjustment_id', '')::uuid;
    v_amount := (t ->> 'amount')::numeric;

    if num_nonnulls(v_line, v_adj) <> 1 then
      raise exception 'Each allocation must target exactly one bill line or charge.' using errcode = '22023';
    end if;
    perform public._assert_money(v_amount, 'Allocation amount');

    v_key := coalesce(v_line::text, v_adj::text);
    if v_key = any(v_seen) then
      raise exception 'The same balance appears more than once.' using errcode = '22023';
    end if;
    v_seen := v_seen || v_key;

    if v_line is not null then
      if not exists (
        select 1 from public.bill_allocation_lines l
        join public.bill_allocations a on a.id = l.allocation_id
        where l.id = v_line and l.occupant_id = p_occupant_id and a.status = 'finalized'
      ) then
        raise exception 'Bill line does not belong to this occupant or is not finalized.' using errcode = '22023';
      end if;
      v_outstanding := public.line_outstanding(v_line);
    else
      if not exists (select 1 from public.financial_adjustments a
                     where a.id = v_adj and a.occupant_id = p_occupant_id and a.allocation_line_id is null) then
        raise exception 'Charge does not belong to this occupant.' using errcode = '22023';
      end if;
      v_outstanding := public.charge_outstanding(v_adj);
    end if;

    if v_amount > v_outstanding then
      raise exception 'Allocation of % exceeds outstanding balance of %.', v_amount, v_outstanding
        using errcode = '22023';
    end if;

    allocation_line_id := v_line; adjustment_id := v_adj; amount := v_amount;
    return next;
  end loop;
end;
$$;

create or replace function public._next_receipt_number(p_prefix text, p_date date)
returns text language sql set search_path = '' as $$
  select p_prefix || '-' || to_char(p_date, 'YYYYMM') || '-' || lpad(nextval('public.receipt_number_seq')::text, 6, '0');
$$;

-- ---------------------------------------------------------------------
-- Bill allocation: drafts
-- p_lines: [{occupant_id, occupancy_id?, room_id?, basis_value?, eligible_days?, period_days?, amount, note?}]
-- ---------------------------------------------------------------------
create or replace function public.save_allocation_draft(
  p_bill_id uuid,
  p_method text,
  p_proration text,
  p_vacancy_policy text,
  p_owner_remainder numeric,
  p_lines jsonb,
  p_template_id uuid default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_bill public.bills%rowtype;
  v_alloc_id uuid;
  l jsonb;
  v_occupant uuid;
  v_occupancy uuid;
  v_amount numeric;
begin
  select * into v_bill from public.bills where id = p_bill_id for update;
  if not found then raise exception 'Bill not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('bills.manage', v_bill.property_id);

  if v_bill.status = 'void' then
    raise exception 'Cannot allocate a void bill.' using errcode = '55000';
  end if;
  if exists (select 1 from public.bill_allocations where bill_id = p_bill_id and status = 'finalized') then
    raise exception 'This bill already has a finalized allocation.' using errcode = '55000';
  end if;
  perform public._assert_money(coalesce(p_owner_remainder, 0), 'Owner remainder', true);
  if jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Lines must be an array.' using errcode = '22023';
  end if;

  select id into v_alloc_id from public.bill_allocations where bill_id = p_bill_id and status = 'draft';
  if v_alloc_id is null then
    insert into public.bill_allocations (bill_id, method, proration, vacancy_policy, template_id, owner_remainder, notes)
    values (p_bill_id, p_method, p_proration, p_vacancy_policy, p_template_id, coalesce(p_owner_remainder, 0), p_notes)
    returning id into v_alloc_id;
  else
    update public.bill_allocations
       set method = p_method, proration = p_proration, vacancy_policy = p_vacancy_policy,
           template_id = p_template_id, owner_remainder = coalesce(p_owner_remainder, 0), notes = p_notes
     where id = v_alloc_id;
    delete from public.bill_allocation_lines where allocation_id = v_alloc_id;
  end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_occupant := (l ->> 'occupant_id')::uuid;
    v_occupancy := nullif(l ->> 'occupancy_id', '')::uuid;
    v_amount := (l ->> 'amount')::numeric;
    perform public._assert_money(v_amount, 'Line amount', true);

    if not exists (select 1 from public.occupants where id = v_occupant and property_id = v_bill.property_id) then
      raise exception 'Occupant does not belong to this property.' using errcode = '22023';
    end if;
    if v_occupancy is not null and not exists (
      select 1 from public.occupancies o where o.id = v_occupancy and o.occupant_id = v_occupant
        and daterange(o.start_date, coalesce(o.end_date, 'infinity'::date), '[]')
            && daterange(v_bill.period_start, v_bill.period_end, '[]')) then
      raise exception 'Occupancy is not eligible for this bill period.' using errcode = '22023';
    end if;

    insert into public.bill_allocation_lines (allocation_id, occupant_id, occupancy_id, room_id, basis_value,
                                              eligible_days, period_days, amount, note)
    values (v_alloc_id, v_occupant, v_occupancy, nullif(l ->> 'room_id', '')::uuid,
            nullif(l ->> 'basis_value', '')::numeric, nullif(l ->> 'eligible_days', '')::int,
            nullif(l ->> 'period_days', '')::int, v_amount, nullif(l ->> 'note', ''));
  end loop;

  return v_alloc_id;
end;
$$;

create or replace function public.delete_allocation_draft(p_allocation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_property uuid; v_status text;
begin
  select b.property_id, a.status into v_property, v_status
  from public.bill_allocations a join public.bills b on b.id = a.bill_id where a.id = p_allocation_id;
  if v_property is null then raise exception 'Allocation not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('bills.manage', v_property);
  if v_status <> 'draft' then
    raise exception 'Only draft allocations can be deleted.' using errcode = '55000';
  end if;
  delete from public.bill_allocations where id = p_allocation_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Bill allocation: finalize (idempotent)
-- ---------------------------------------------------------------------
create or replace function public.finalize_bill_allocation(p_allocation_id uuid, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_alloc public.bill_allocations%rowtype;
  v_bill public.bills%rowtype;
  v_lines_total numeric;
  v_bad_occupant text;
begin
  select * into v_alloc from public.bill_allocations where id = p_allocation_id for update;
  if not found then raise exception 'Allocation not found.' using errcode = 'P0002'; end if;
  select * into v_bill from public.bills where id = v_alloc.bill_id for update;
  perform public.require_permission('allocations.finalize', v_bill.property_id);

  if v_alloc.status = 'finalized' then
    return v_alloc.id;                                  -- idempotent
  end if;
  if v_bill.status = 'void' then
    raise exception 'Cannot finalize an allocation for a void bill.' using errcode = '55000';
  end if;
  if v_bill.is_estimate then
    raise exception 'The bill amount is still an estimate. Confirm the actual amount before finalizing.'
      using errcode = '55000';
  end if;
  if v_bill.amount <= 0 then
    raise exception 'Bill amount must be greater than zero to finalize.' using errcode = '55000';
  end if;

  select coalesce(sum(amount), 0) into v_lines_total from public.bill_allocation_lines where allocation_id = v_alloc.id;
  if v_lines_total + v_alloc.owner_remainder <> v_bill.amount then
    raise exception 'Allocation total (% + owner remainder %) does not equal bill amount % (difference %).',
      v_lines_total, v_alloc.owner_remainder, v_bill.amount,
      v_bill.amount - v_lines_total - v_alloc.owner_remainder
      using errcode = '22023';
  end if;

  -- Eligibility: every allocated occupant must have occupied during the bill period
  select oc.full_name into v_bad_occupant
  from public.bill_allocation_lines l join public.occupants oc on oc.id = l.occupant_id
  where l.allocation_id = v_alloc.id and l.amount > 0
    and not exists (
      select 1 from public.occupancies o where o.occupant_id = l.occupant_id
        and daterange(o.start_date, coalesce(o.end_date, 'infinity'::date), '[]')
            && daterange(v_bill.period_start, v_bill.period_end, '[]'))
  limit 1;
  if v_bad_occupant is not null then
    raise exception '% did not occupy the property during this bill period.', v_bad_occupant using errcode = '22023';
  end if;

  perform public._set_reason(coalesce(p_reason, 'Allocation finalized'));
  update public.bill_allocations
     set status = 'finalized', finalized_at = now(), finalized_by = auth.uid()
   where id = v_alloc.id;
  if v_bill.status = 'draft' then
    update public.bills set status = 'open' where id = v_bill.id;
  end if;
  return v_alloc.id;
end;
$$;

-- ---------------------------------------------------------------------
-- Adjustments (the only way to change amounts after finalization)
-- ---------------------------------------------------------------------
create or replace function public.create_adjustment(
  p_occupant_id uuid,
  p_adjustment_type text,
  p_amount numeric,
  p_reason text,
  p_allocation_line_id uuid default null,
  p_description text default null,
  p_due_date date default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_property uuid;
  v_id uuid;
  v_outstanding numeric;
begin
  if p_idempotency_key is not null then
    select id into v_id from public.financial_adjustments where idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;

  v_property := public._lock_occupant(p_occupant_id);
  perform public.require_permission('allocations.finalize', v_property);

  if p_amount is null or p_amount = 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Adjustment amount must be non-zero with at most 2 decimals.' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'A reason is required for every adjustment.' using errcode = '22023';
  end if;
  if p_adjustment_type = 'charge' and p_amount < 0 then
    raise exception 'A charge must be positive.' using errcode = '22023';
  end if;
  if p_adjustment_type in ('waiver','credit_note') and p_amount > 0 then
    raise exception 'Waivers and credit notes reduce the balance and must be negative.' using errcode = '22023';
  end if;

  if p_allocation_line_id is not null then
    if not exists (select 1 from public.bill_allocation_lines l
                   join public.bill_allocations a on a.id = l.allocation_id
                   where l.id = p_allocation_line_id and l.occupant_id = p_occupant_id and a.status = 'finalized') then
      raise exception 'Bill line does not belong to this occupant or is not finalized.' using errcode = '22023';
    end if;
    v_outstanding := public.line_outstanding(p_allocation_line_id);
    if v_outstanding + p_amount < 0 then
      raise exception 'This adjustment would reduce the line below the amount already paid. Maximum reduction is %.', v_outstanding
        using errcode = '22023';
    end if;
  elsif p_adjustment_type <> 'charge' then
    raise exception 'Only charges can be created without a bill line.' using errcode = '22023';
  end if;

  perform public._set_reason(p_reason);
  insert into public.financial_adjustments (property_id, occupant_id, allocation_line_id, adjustment_type, amount,
                                            description, due_date, reason, idempotency_key)
  values (v_property, p_occupant_id, p_allocation_line_id, p_adjustment_type, p_amount,
          p_description, p_due_date, p_reason, p_idempotency_key)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------
create or replace function public.record_payment(
  p_occupant_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_paid_at date,
  p_allocations jsonb default '[]'::jsonb,
  p_excess_to_credit boolean default false,
  p_reference text default null,
  p_notes text default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_property uuid;
  v_payment_id uuid;
  v_existing public.payments%rowtype;
  v_total numeric := 0;
  v_excess numeric;
  v_lines uuid[] := '{}';
  v_adjs uuid[] := '{}';
  v_amts numeric[] := '{}';
  r record;
begin
  -- Idempotency: replaying the same request returns the original payment
  if p_idempotency_key is not null then
    select * into v_existing from public.payments where idempotency_key = p_idempotency_key;
    if found then
      if v_existing.occupant_id <> p_occupant_id or v_existing.amount <> p_amount then
        raise exception 'Idempotency key was already used for a different payment.' using errcode = '23505';
      end if;
      return v_existing.id;
    end if;
  end if;

  v_property := public._lock_occupant(p_occupant_id);
  perform public.require_permission('payments.manage', v_property);
  perform public._assert_money(p_amount, 'Payment amount');

  if p_paid_at is null or p_paid_at > current_date + 1 then
    raise exception 'Payment date is required and cannot be in the future.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.payment_methods where code = p_payment_method and is_active) then
    raise exception 'Unknown or inactive payment method.' using errcode = '22023';
  end if;

  for r in select * from public._validate_targets(p_occupant_id, coalesce(p_allocations, '[]'::jsonb)) loop
    v_lines := v_lines || r.allocation_line_id;
    v_adjs := v_adjs || r.adjustment_id;
    v_amts := v_amts || r.amount;
    v_total := v_total + r.amount;
  end loop;

  if v_total > p_amount then
    raise exception 'Allocations (%) exceed the payment amount (%).', v_total, p_amount using errcode = '22023';
  end if;
  v_excess := p_amount - v_total;
  if v_excess > 0 and not coalesce(p_excess_to_credit, false) then
    raise exception 'Unallocated amount of %. Allocate it to balances or record it as occupant credit.', v_excess
      using errcode = '22023';
  end if;

  perform public._set_reason(coalesce(p_notes, 'Payment recorded'));
  insert into public.payments (property_id, occupant_id, kind, amount, payment_method, reference, paid_at,
                               receipt_number, notes, idempotency_key)
  values (v_property, p_occupant_id, 'payment', p_amount, p_payment_method, nullif(trim(p_reference), ''), p_paid_at,
          public._next_receipt_number('RCPT', p_paid_at), p_notes, p_idempotency_key)
  returning id into v_payment_id;

  for i in 1 .. coalesce(array_length(v_amts, 1), 0) loop
    insert into public.payment_allocations (payment_id, allocation_line_id, adjustment_id, amount)
    values (v_payment_id, v_lines[i], v_adjs[i], v_amts[i]);
  end loop;

  if v_excess > 0 then
    insert into public.credit_balances (property_id, occupant_id, entry_type, amount, payment_id, reason)
    values (v_property, p_occupant_id, 'overpayment', v_excess, v_payment_id, 'Overpayment held as credit');
  end if;

  return v_payment_id;
end;
$$;

-- Reverse a payment: never deletes; writes negative mirror records. Idempotent.
create or replace function public.reverse_payment(p_payment_id uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_orig public.payments%rowtype;
  v_rev_id uuid;
  v_credit_from_payment numeric;
  r record;
begin
  select * into v_orig from public.payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  perform public._lock_occupant(v_orig.occupant_id);
  perform public.require_permission('payments.reverse', v_orig.property_id);

  select id into v_rev_id from public.payments where reverses_payment_id = p_payment_id;
  if v_rev_id is not null then return v_rev_id; end if;    -- idempotent

  if v_orig.kind <> 'payment' then
    raise exception 'Only payments can be reversed.' using errcode = '55000';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'A reason is required to reverse a payment.' using errcode = '22023';
  end if;

  select coalesce(sum(amount), 0) into v_credit_from_payment
  from public.credit_balances where payment_id = p_payment_id and entry_type = 'overpayment';
  if v_credit_from_payment > public.occupant_credit(v_orig.occupant_id) then
    raise exception 'Credit created by this payment has already been used or refunded. Reverse those first.'
      using errcode = '55000';
  end if;

  perform public._set_reason(p_reason);
  insert into public.payments (property_id, occupant_id, kind, reverses_payment_id, amount, payment_method,
                               reference, paid_at, receipt_number, reason)
  values (v_orig.property_id, v_orig.occupant_id, 'reversal', v_orig.id, -v_orig.amount, v_orig.payment_method,
          v_orig.receipt_number, current_date, public._next_receipt_number('REV', current_date), p_reason)
  returning id into v_rev_id;

  for r in select * from public.payment_allocations where payment_id = p_payment_id and reverses_allocation_id is null loop
    insert into public.payment_allocations (payment_id, allocation_line_id, adjustment_id, amount, reverses_allocation_id)
    values (v_rev_id, r.allocation_line_id, r.adjustment_id, -r.amount, r.id);
  end loop;

  if v_credit_from_payment > 0 then
    insert into public.credit_balances (property_id, occupant_id, entry_type, amount, payment_id, reason)
    values (v_orig.property_id, v_orig.occupant_id, 'reversal', -v_credit_from_payment, v_rev_id, p_reason);
  end if;

  return v_rev_id;
end;
$$;

-- Apply existing credit to outstanding balances
create or replace function public.apply_credit(p_occupant_id uuid, p_allocations jsonb, p_reason text default null)
returns numeric
language plpgsql security definer set search_path = '' as $$
declare
  v_property uuid;
  v_total numeric := 0;
  v_credit numeric;
  v_lines uuid[] := '{}';
  v_adjs uuid[] := '{}';
  v_amts numeric[] := '{}';
  r record;
begin
  v_property := public._lock_occupant(p_occupant_id);
  perform public.require_permission('payments.manage', v_property);

  for r in select * from public._validate_targets(p_occupant_id, p_allocations) loop
    v_lines := v_lines || r.allocation_line_id;
    v_adjs := v_adjs || r.adjustment_id;
    v_amts := v_amts || r.amount;
    v_total := v_total + r.amount;
  end loop;
  if v_total = 0 then
    raise exception 'Nothing to apply.' using errcode = '22023';
  end if;

  v_credit := public.occupant_credit(p_occupant_id);
  if v_total > v_credit then
    raise exception 'Credit available is %, cannot apply %.', v_credit, v_total using errcode = '22023';
  end if;

  perform public._set_reason(coalesce(p_reason, 'Credit applied'));
  for i in 1 .. array_length(v_amts, 1) loop
    insert into public.credit_balances (property_id, occupant_id, entry_type, amount, allocation_line_id, adjustment_id, reason)
    values (v_property, p_occupant_id, 'applied', -v_amts[i], v_lines[i], v_adjs[i],
            coalesce(p_reason, 'Credit applied'));
  end loop;
  return v_total;
end;
$$;

-- Refund occupant credit (money leaves the house)
create or replace function public.refund_credit(
  p_occupant_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_reason text,
  p_reference text default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_property uuid;
  v_id uuid;
  v_credit numeric;
begin
  if p_idempotency_key is not null then
    select id into v_id from public.payments where idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;

  v_property := public._lock_occupant(p_occupant_id);
  perform public.require_permission('payments.manage', v_property);
  perform public._assert_money(p_amount, 'Refund amount');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'A reason is required for refunds.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.payment_methods where code = p_payment_method and is_active) then
    raise exception 'Unknown or inactive payment method.' using errcode = '22023';
  end if;

  v_credit := public.occupant_credit(p_occupant_id);
  if p_amount > v_credit then
    raise exception 'Refund of % exceeds available credit of %.', p_amount, v_credit using errcode = '22023';
  end if;

  perform public._set_reason(p_reason);
  insert into public.payments (property_id, occupant_id, kind, amount, payment_method, reference, paid_at,
                               receipt_number, reason, idempotency_key)
  values (v_property, p_occupant_id, 'refund', -p_amount, p_payment_method, p_reference, current_date,
          public._next_receipt_number('RFND', current_date), p_reason, p_idempotency_key)
  returning id into v_id;

  insert into public.credit_balances (property_id, occupant_id, entry_type, amount, payment_id, reason)
  values (v_property, p_occupant_id, 'refund', -p_amount, v_id, p_reason);
  return v_id;
end;
$$;

-- Void a bill that has no finalized allocation
create or replace function public.void_bill(p_bill_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_bill public.bills%rowtype;
begin
  select * into v_bill from public.bills where id = p_bill_id for update;
  if not found then raise exception 'Bill not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('bills.manage', v_bill.property_id);
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'A reason is required to void a bill.' using errcode = '22023';
  end if;
  perform public._set_reason(p_reason);
  delete from public.bill_allocations where bill_id = p_bill_id and status = 'draft';
  update public.bills set status = 'void', void_reason = p_reason where id = p_bill_id;  -- guard trigger blocks if finalized
end;
$$;
