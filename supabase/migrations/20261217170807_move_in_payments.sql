-- =====================================================================
-- HomeBase · move-in payments
--
-- A plain record of what was paid to get into the house: booking fee,
-- deposits, advance rental and so on. It is a notebook only: these rows
-- never feed balances, reports or settle-up.
-- =====================================================================

create table public.move_in_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  kind text not null check (kind in ('booking', 'deposit', 'advance_rent', 'security_deposit', 'utility_deposit', 'key_deposit', 'agency_fee', 'other')),
  title text check (title is null or char_length(title) <= 120),
  amount numeric(12, 2) not null check (amount > 0),
  paid_on date,
  paid_by uuid references public.household_members (id) on delete set null,
  refundable boolean not null default false,
  refunded_on date,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint move_in_refund check (refunded_on is null or refundable)
);
create index move_in_payments_household on public.move_in_payments (household_id, paid_on);
create trigger move_in_payments_updated before update on public.move_in_payments for each row execute function public.set_updated_at();

alter table public.move_in_payments enable row level security;
revoke all on public.move_in_payments from anon, authenticated;
grant select on public.move_in_payments to authenticated;
create policy move_in_payments_select on public.move_in_payments for select to authenticated using (public.is_household_member(household_id));
create trigger move_in_payments_audit after insert or update or delete on public.move_in_payments for each row execute function public.log_activity();

create or replace function public.validate_move_in_payment(
  p_household uuid, p_kind text, p_title text, p_amount numeric, p_paid_by uuid, p_refundable boolean, p_refunded_on date, p_notes text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind is null or p_kind not in ('booking', 'deposit', 'advance_rent', 'security_deposit', 'utility_deposit', 'key_deposit', 'agency_fee', 'other') then
    perform fail('Choose what the payment was for.');
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 10000000 then perform fail('Enter a valid amount.'); end if;
  if p_title is not null and char_length(p_title) > 120 then perform fail('Keep the name under 120 characters.'); end if;
  if p_notes is not null and char_length(p_notes) > 1000 then perform fail('Keep the note under 1000 characters.'); end if;
  if p_refunded_on is not null and not coalesce(p_refundable, false) then perform fail('Only a refundable payment can be marked as refunded.'); end if;
  if p_paid_by is not null and not exists (select 1 from household_members where id = p_paid_by and household_id = p_household) then
    perform fail('Whoever paid must be a member of this house.');
  end if;
end $$;

create or replace function public.add_move_in_payment(
  p_household uuid, p_kind text, p_amount numeric, p_title text default null, p_paid_on date default null, p_paid_by uuid default null,
  p_refundable boolean default false, p_refunded_on date default null, p_notes text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_move_in_payment(p_household, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_by, p_refundable, p_refunded_on, nullif(trim(p_notes), ''));
  insert into move_in_payments (household_id, kind, title, amount, paid_on, paid_by, refundable, refunded_on, notes, created_by)
  values (p_household, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_on, p_paid_by, coalesce(p_refundable, false), p_refunded_on, nullif(trim(p_notes), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_move_in_payment(
  p_payment uuid, p_kind text, p_amount numeric, p_title text default null, p_paid_on date default null, p_paid_by uuid default null,
  p_refundable boolean default false, p_refunded_on date default null, p_notes text default null
) returns void language plpgsql security definer set search_path = public as $$
declare m move_in_payments%rowtype;
begin
  select * into m from move_in_payments where id = p_payment for update;
  if not found then perform fail('Payment not found.', 'P0002'); end if;
  perform require_member(m.household_id);
  perform validate_move_in_payment(m.household_id, p_kind, nullif(trim(p_title), ''), p_amount, p_paid_by, p_refundable, p_refunded_on, nullif(trim(p_notes), ''));
  update move_in_payments set kind = p_kind, title = nullif(trim(p_title), ''), amount = p_amount, paid_on = p_paid_on, paid_by = p_paid_by,
    refundable = coalesce(p_refundable, false), refunded_on = p_refunded_on, notes = nullif(trim(p_notes), '')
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
  delete from move_in_payments where id = p_payment;
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('validate_move_in_payment', 'add_move_in_payment', 'update_move_in_payment', 'delete_move_in_payment')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.add_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text),
  public.update_move_in_payment(uuid, text, numeric, text, date, uuid, boolean, date, text),
  public.delete_move_in_payment(uuid)
to authenticated;
