-- =====================================================================
-- HomeBase · move-in payments: refund amount and receipts
--
-- refund_amount is what the house expects back when it moves out. Empty
-- means the whole payment (for a refundable one). Receipts are ordinary
-- documents attached with entity_type = 'move_in'.
-- =====================================================================

alter table public.move_in_payments
  add column refund_amount numeric(12, 2) check (refund_amount is null or refund_amount > 0),
  add constraint move_in_refund_amount check (refund_amount is null or (refundable and refund_amount <= amount));

alter table public.documents drop constraint documents_entity_type_check;
alter table public.documents add constraint documents_entity_type_check
  check (entity_type is null or entity_type in ('bill', 'expense', 'rent_period', 'rent_payment', 'transfer', 'chore', 'maintenance', 'inventory', 'remark', 'announcement', 'move_in'));

drop function public.add_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text);
drop function public.update_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text);
drop function public.validate_move_in_payment(uuid, text, text, numeric, uuid, boolean, date, text);

create or replace function public.validate_move_in_payment(
  p_household uuid, p_kind text, p_title text, p_amount numeric, p_paid_by uuid, p_refundable boolean, p_refunded_on date, p_notes text, p_refund_amount numeric
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind is null or p_kind not in ('booking', 'deposit', 'advance_rent', 'security_deposit', 'utility_deposit', 'key_deposit', 'agency_fee', 'other') then
    perform fail('Choose what the payment was for.');
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 10000000 then perform fail('Enter a valid amount.'); end if;
  if p_title is not null and char_length(p_title) > 120 then perform fail('Keep the name under 120 characters.'); end if;
  if p_notes is not null and char_length(p_notes) > 1000 then perform fail('Keep the note under 1000 characters.'); end if;
  if p_refunded_on is not null and not coalesce(p_refundable, false) then perform fail('Only a refundable payment can be marked as refunded.'); end if;
  if p_refund_amount is not null and (not coalesce(p_refundable, false) or p_refund_amount <= 0 or p_refund_amount > p_amount) then
    perform fail('The amount to get back must be more than zero and no more than what was paid.');
  end if;
  if p_paid_by is not null and not exists (select 1 from household_members where id = p_paid_by and household_id = p_household) then
    perform fail('Whoever paid must be a member of this house.');
  end if;
end $$;

create or replace function public.add_move_in_payment(
  p_household uuid, p_kind text, p_amount numeric, p_title text default null, p_paid_on date default null, p_paid_by uuid default null,
  p_refundable boolean default false, p_refunded_on date default null, p_notes text default null, p_refund_amount numeric default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_move_in_payment(p_household, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_by, p_refundable, p_refunded_on, nullif(trim(p_notes), ''), p_refund_amount);
  insert into move_in_payments (household_id, kind, title, amount, paid_on, paid_by, refundable, refunded_on, notes, refund_amount, created_by)
  values (p_household, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_on, p_paid_by, coalesce(p_refundable, false), p_refunded_on, nullif(trim(p_notes), ''), p_refund_amount, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_move_in_payment(
  p_payment uuid, p_kind text, p_amount numeric, p_title text default null, p_paid_on date default null, p_paid_by uuid default null,
  p_refundable boolean default false, p_refunded_on date default null, p_notes text default null, p_refund_amount numeric default null
) returns void language plpgsql security definer set search_path = public as $$
declare m move_in_payments%rowtype;
begin
  select * into m from move_in_payments where id = p_payment for update;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  perform require_member(m.household_id);
  perform validate_move_in_payment(m.household_id, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_by, p_refundable, p_refunded_on, nullif(trim(p_notes), ''), p_refund_amount);
  update move_in_payments set kind = p_kind, title = nullif(trim(p_title), ''), amount = p_amount, paid_on = p_paid_on, paid_by = p_paid_by,
    refundable = coalesce(p_refundable, false), refunded_on = p_refunded_on, notes = nullif(trim(p_notes), ''), refund_amount = p_refund_amount
  where id = p_payment;
end $$;

create or replace function public.delete_move_in_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m move_in_payments%rowtype;
begin
  select * into m from move_in_payments where id = p_payment for update;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  perform require_member(m.household_id);
  if m.created_by is distinct from auth.uid() and not is_household_owner(m.household_id) then
    perform fail('Only whoever added it, or the owner, can delete it.', '42501');
  end if;
  update documents set deleted_at = now() where entity_type = 'move_in' and entity_id = p_payment and deleted_at is null;
  delete from move_in_payments where id = p_payment;
end $$;

revoke execute on function public.validate_move_in_payment(uuid, text, text, numeric, uuid, boolean, date, text, numeric) from public, anon, authenticated;
revoke execute on function public.add_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text, numeric) from public, anon, authenticated;
revoke execute on function public.update_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text, numeric) from public, anon, authenticated;
grant execute on function
  public.add_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text, numeric),
  public.update_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text, numeric)
to authenticated;
