-- =====================================================================
-- HomeBase · 0003 · Triggers: timestamps, audit trail, immutability,
-- occupancy integrity, admin protections
-- =====================================================================

-- ---------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------
create or replace function public.tg_set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','properties','rooms','occupants','occupancies','occupant_contribution_rules','bill_categories',
    'allocation_templates','recurring_bill_rules','bills','bill_allocations','expense_categories','contractors',
    'assets','maintenance_requests','expenses','asset_maintenance','house_events','tasks','documents']
  loop
    execute format('create trigger set_updated_at before update on public.%I
                    for each row execute function public.tg_set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- created_by defaults to the authenticated user
-- ---------------------------------------------------------------------
create or replace function public.tg_set_created_by()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.created_by is null then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'properties','rooms','occupants','occupancies','occupant_contribution_rules','allocation_templates',
    'recurring_bill_rules','bills','bill_allocations','financial_adjustments','payments','credit_balances',
    'contractors','assets','maintenance_requests','maintenance_updates','expenses','asset_maintenance',
    'house_events','tasks','documents','role_assignments']
  loop
    execute format('create trigger set_created_by before insert on public.%I
                    for each row execute function public.tg_set_created_by()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Audit trail: actor, timestamp, entity, action, before/after, reason.
-- Callers may set a reason for the current transaction with
--   select set_config('homebase.audit_reason', '...', true);
-- ---------------------------------------------------------------------
create or replace function public.tg_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_changed text[];
  v_row jsonb;
  v_property uuid;
  v_email text;
begin
  if tg_op in ('UPDATE','DELETE') then v_before := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_after := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_changed
    from jsonb_object_keys(v_after) k
    where k not in ('updated_at') and (v_before -> k) is distinct from (v_after -> k);
    if v_changed is null then
      return new;                         -- no-op update, nothing to audit
    end if;
  end if;

  v_row := coalesce(v_after, v_before);
  v_property := case
    when tg_table_name = 'properties' then (v_row ->> 'id')::uuid
    when v_row ? 'property_id' then nullif(v_row ->> 'property_id', '')::uuid
    else null end;

  -- Never store sensitive identifiers in audit snapshots
  if tg_table_name = 'occupants' then
    v_before := v_before - 'id_number';
    v_after  := v_after  - 'id_number';
  end if;

  select email into v_email from public.profiles where id = auth.uid();

  insert into public.audit_logs (actor_id, actor_email, property_id, entity_type, entity_id, action,
                                 before_data, after_data, changed_fields, reason)
  values (auth.uid(), v_email, v_property, tg_table_name, nullif(v_row ->> 'id','')::uuid,
          lower(tg_op), v_before, v_after, v_changed,
          nullif(current_setting('homebase.audit_reason', true), ''));

  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'properties','rooms','occupants','occupancies','occupant_contribution_rules','bill_categories',
    'allocation_templates','recurring_bill_rules','bills','bill_allocations','bill_allocation_lines',
    'payment_methods','financial_adjustments','payments','payment_allocations','credit_balances',
    'expense_categories','contractors','assets','maintenance_requests','maintenance_updates','expenses',
    'asset_maintenance','house_events','tasks','documents','role_assignments','role_permissions',
    'system_settings']
  loop
    execute format('create trigger audit after insert or update or delete on public.%I
                    for each row execute function public.tg_audit()', t);
  end loop;
end $$;

-- profiles: audit status/role-relevant changes only (not last_seen_at)
create trigger audit after insert or delete or update of status, email, full_name, phone
  on public.profiles for each row execute function public.tg_audit();

-- ---------------------------------------------------------------------
-- Immutability of the financial ledger & audit log
-- ---------------------------------------------------------------------
create or replace function public.tg_block_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% records are immutable. Use a reversal or adjustment instead.', tg_table_name
    using errcode = '55000';
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['payments','payment_allocations','credit_balances','financial_adjustments',
                           'audit_logs','maintenance_updates']
  loop
    execute format('create trigger immutable before update or delete on public.%I
                    for each row execute function public.tg_block_mutation()', t);
  end loop;
end $$;

-- Finalized allocations cannot be changed or deleted
create or replace function public.tg_allocation_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'finalized' then
    raise exception 'Finalized allocations are immutable. Post an adjustment instead.' using errcode = '55000';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger allocation_guard before update or delete on public.bill_allocations
  for each row execute function public.tg_allocation_guard();

create or replace function public.tg_allocation_line_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.bill_allocations
  where id = coalesce(new.allocation_id, old.allocation_id);
  if v_status = 'finalized' then
    raise exception 'Lines of a finalized allocation are immutable.' using errcode = '55000';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger allocation_line_guard before insert or update or delete on public.bill_allocation_lines
  for each row execute function public.tg_allocation_line_guard();

-- Bills with a finalized allocation: financial fields are locked
create or replace function public.tg_bill_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.bill_allocations where bill_id = old.id and status = 'finalized') then
    if tg_op = 'DELETE' then
      raise exception 'A bill with a finalized allocation cannot be deleted.' using errcode = '55000';
    end if;
    if new.amount is distinct from old.amount
       or new.period_start is distinct from old.period_start
       or new.period_end is distinct from old.period_end
       or new.property_id is distinct from old.property_id
       or new.bill_category_id is distinct from old.bill_category_id
       or (new.status = 'void' and old.status <> 'void') then
      raise exception 'This bill''s allocation is finalized; amount, period, category and status are locked. Use adjustments to correct balances.'
        using errcode = '55000';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger bill_guard before update or delete on public.bills
  for each row execute function public.tg_bill_guard();

-- Expenses: no hard delete of recorded expenses — void instead
create or replace function public.tg_expense_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Expenses cannot be deleted; void them with a reason.' using errcode = '55000';
  end if;
  if old.status = 'void' then
    raise exception 'Voided expenses cannot be modified.' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger expense_guard before update or delete on public.expenses
  for each row execute function public.tg_expense_guard();

-- ---------------------------------------------------------------------
-- Occupancy integrity
-- ---------------------------------------------------------------------
create or replace function public.tg_occupancy_validate()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_room record;
  v_occupant_property uuid;
  v_new_range daterange := daterange(new.start_date, coalesce(new.end_date, 'infinity'::date), '[]');
  v_count int;
begin
  select property_id, max_occupants, status, name into v_room from public.rooms where id = new.room_id;
  select property_id into v_occupant_property from public.occupants where id = new.occupant_id;

  if v_room.property_id <> new.property_id or v_occupant_property <> new.property_id then
    raise exception 'Occupant, room and occupancy must belong to the same property.' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' and v_room.status = 'inactive' then
    raise exception 'Room % is inactive and cannot be assigned.', v_room.name using errcode = '23514';
  end if;

  if exists (
    select 1 from public.occupancies o
    where o.occupant_id = new.occupant_id and o.id <> new.id
      and daterange(o.start_date, coalesce(o.end_date, 'infinity'::date), '[]') && v_new_range
  ) then
    raise exception 'This occupant already has an occupancy overlapping these dates.' using errcode = '23P01';
  end if;

  select count(*) into v_count from public.occupancies o
  where o.room_id = new.room_id and o.id <> new.id
    and daterange(o.start_date, coalesce(o.end_date, 'infinity'::date), '[]') && v_new_range;
  if v_count >= v_room.max_occupants then
    raise exception 'Room % is at capacity (% occupant(s)) for these dates.', v_room.name, v_room.max_occupants
      using errcode = '23P01';
  end if;

  -- Never rewrite history that has already been billed
  if tg_op = 'UPDATE' and exists (
    select 1 from public.bill_allocation_lines l
    join public.bill_allocations a on a.id = l.allocation_id and a.status = 'finalized'
    join public.bills b on b.id = a.bill_id
    where l.occupancy_id = new.id
      and not (daterange(b.period_start, b.period_end, '[]') && v_new_range)
  ) then
    raise exception 'These dates would exclude periods already billed to this occupancy.' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger occupancy_validate before insert or update on public.occupancies
  for each row execute function public.tg_occupancy_validate();

-- ---------------------------------------------------------------------
-- Profiles from Supabase Auth (invite-only; public sign-up disabled)
-- ---------------------------------------------------------------------
create or replace function public.tg_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name, status)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data ->> 'full_name', null), 'invited')
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.tg_handle_new_user();

-- Users cannot change their own status/email; protect the last owner
create or replace function public.tg_profile_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('homebase.system_op', true), '') <> 'on'
     and not public.has_global_permission('admins.manage')
     and (new.status is distinct from old.status or new.email is distinct from old.email) then
    raise exception 'You cannot change account status or email.' using errcode = '42501';
  end if;

  if old.status = 'active' and new.status <> 'active' and exists (
       select 1 from public.role_assignments ra join public.roles r on r.id = ra.role_id
       where ra.profile_id = old.id and r.key = 'owner')
     and (select count(distinct ra.profile_id) from public.role_assignments ra
          join public.roles r on r.id = ra.role_id join public.profiles p on p.id = ra.profile_id
          where r.key = 'owner' and p.status = 'active') <= 1 then
    raise exception 'The last active Owner cannot be disabled.' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger profile_guard before update on public.profiles
  for each row execute function public.tg_profile_guard();

create or replace function public.tg_role_assignment_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_role text;
begin
  select key into v_role from public.roles where id = coalesce(new.role_id, old.role_id);
  if v_role = 'owner' and auth.uid() is not null
     and coalesce(current_setting('homebase.system_op', true), '') <> 'on'
     and not exists (select 1 from public.role_assignments ra join public.roles r on r.id = ra.role_id
                     where ra.profile_id = auth.uid() and r.key = 'owner') then
    raise exception 'Only an Owner can grant or revoke the Owner role.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' and v_role = 'owner'
     and (select count(*) from public.role_assignments ra join public.roles r on r.id = ra.role_id
          where r.key = 'owner') <= 1 then
    raise exception 'At least one Owner must remain.' using errcode = '55000';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger role_assignment_guard before insert or delete on public.role_assignments
  for each row execute function public.tg_role_assignment_guard();

create or replace function public.tg_role_permission_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.roles where id = coalesce(new.role_id, old.role_id) and key = 'owner') then
    raise exception 'Owner permissions cannot be modified.' using errcode = '55000';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger role_permission_guard before insert or delete on public.role_permissions
  for each row execute function public.tg_role_permission_guard();
