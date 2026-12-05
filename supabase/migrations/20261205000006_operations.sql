-- =====================================================================
-- HomeBase · 0006 · Operational functions & production reference data
-- =====================================================================

-- ---------------------------------------------------------------------
-- Reference data required in production (not demo data)
-- ---------------------------------------------------------------------
insert into public.payment_methods (code, name, sort_order) values
  ('cash', 'Cash', 10),
  ('bank_transfer', 'Bank transfer', 20),
  ('duitnow', 'DuitNow', 30),
  ('other', 'Other', 90);

insert into public.bill_categories (property_id, code, name, icon, color, default_allocation_method, sort_order) values
  (null, 'tnb',         'Electricity (TNB)', 'zap',        '#f59e0b', 'equal', 10),
  (null, 'water',       'Water',             'droplets',   '#0ea5e9', 'equal', 20),
  (null, 'internet',    'Internet',          'wifi',       '#8b5cf6', 'equal', 30),
  (null, 'sewerage',    'Sewerage (IWK)',    'waves',      '#14b8a6', 'equal', 40),
  (null, 'maintenance', 'Maintenance fee',   'building-2', '#64748b', 'equal', 50),
  (null, 'gas',         'Gas',               'flame',      '#ef4444', 'equal', 60),
  (null, 'other',       'Other',             'receipt',    '#94a3b8', 'equal', 90);

insert into public.expense_categories (property_id, code, name, color, sort_order) values
  (null, 'repairs',        'Repairs & maintenance', '#f97316', 10),
  (null, 'cleaning',       'Cleaning',              '#22c55e', 20),
  (null, 'supplies',       'Household supplies',    '#06b6d4', 30),
  (null, 'furniture',      'Furniture',             '#a855f7', 40),
  (null, 'appliances',     'Appliances',            '#3b82f6', 50),
  (null, 'insurance',      'Insurance',             '#64748b', 60),
  (null, 'assessment_tax', 'Assessment tax',        '#eab308', 70),
  (null, 'quit_rent',      'Quit rent',             '#ca8a04', 80),
  (null, 'professional',   'Professional fees',     '#ec4899', 90),
  (null, 'other',          'Other',                 '#94a3b8', 99);

insert into public.system_settings (property_id, key, value) values
  (null, 'currency',            '"MYR"'),
  (null, 'locale',              '"en-MY"'),
  (null, 'date_format',         '"dd MMM yyyy"'),
  (null, 'default_proration',   '"none"'),
  (null, 'bill_due_reminder_days', '3'),
  (null, 'document_expiry_reminder_days', '30');

-- ---------------------------------------------------------------------
-- Recurring bills: idempotent (unique (recurring_rule_id, period_start))
-- ---------------------------------------------------------------------
create or replace function public.generate_recurring_bills(p_property_id uuid, p_until date default current_date)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  r public.recurring_bill_rules%rowtype;
  v_months int;
  v_start date;
  v_end date;
  v_count int := 0;
  v_rows int;
  i int;
begin
  perform public.require_permission('bills.manage', p_property_id);
  perform public._set_reason('Recurring bill generation');

  for r in select * from public.recurring_bill_rules
           where property_id = p_property_id and is_active and anchor_date <= p_until loop
    v_months := case r.frequency when 'monthly' then 1 when 'bimonthly' then 2 when 'quarterly' then 3 else 12 end;
    i := 0;
    loop
      v_start := (r.anchor_date + make_interval(months => i * v_months))::date;
      exit when v_start > p_until or (r.end_date is not null and v_start > r.end_date) or i > 240;
      v_end := (v_start + make_interval(months => v_months) - interval '1 day')::date;
      -- Only generate the most recent 24 periods to avoid flooding old history
      if v_start >= (p_until - interval '24 months')::date then
        insert into public.bills (property_id, bill_category_id, recurring_rule_id, title, provider, account_number,
                                  period_start, period_end, due_date, amount, is_estimate, status)
        values (r.property_id, r.bill_category_id, r.id,
                r.name || ' · ' || to_char(v_start, 'Mon YYYY'), r.provider, r.account_number,
                v_start, v_end, v_end + r.due_days_after_period, r.estimated_amount, true, 'draft')
        on conflict on constraint bills_recurring_period_unique do nothing;
        get diagnostics v_rows = row_count;
        v_count := v_count + v_rows;
      end if;
      i := i + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- Occupancy lifecycle
-- ---------------------------------------------------------------------
create or replace function public.move_in_occupant(
  p_occupant_id uuid,
  p_room_id uuid,
  p_start_date date,
  p_rent_amount numeric default null,
  p_deposit_amount numeric default null,
  p_bill_share_weight numeric default 1,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_property uuid; v_id uuid;
begin
  select property_id into v_property from public.occupants where id = p_occupant_id for update;
  if v_property is null then raise exception 'Occupant not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('occupants.manage', v_property);
  if p_start_date is null then raise exception 'Move-in date is required.' using errcode = '22023'; end if;

  perform public._set_reason('Move-in');
  insert into public.occupancies (property_id, occupant_id, room_id, start_date, rent_amount, deposit_amount,
                                  bill_share_weight, notes)
  values (v_property, p_occupant_id, p_room_id, p_start_date, p_rent_amount, p_deposit_amount,
          coalesce(p_bill_share_weight, 1), p_notes)
  returning id into v_id;
  update public.occupants set status = 'active' where id = p_occupant_id and status <> 'active';
  return v_id;
end;
$$;

create or replace function public.move_out_occupant(p_occupancy_id uuid, p_end_date date, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_occ public.occupancies%rowtype;
begin
  select * into v_occ from public.occupancies where id = p_occupancy_id for update;
  if not found then raise exception 'Occupancy not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('occupants.manage', v_occ.property_id);
  if p_end_date is null or p_end_date < v_occ.start_date then
    raise exception 'Move-out date must be on or after the move-in date.' using errcode = '22023';
  end if;
  if v_occ.end_date is not null then
    raise exception 'This occupancy has already ended.' using errcode = '55000';
  end if;

  perform public._set_reason(coalesce(p_reason, 'Move-out'));
  update public.occupancies set end_date = p_end_date, end_reason = p_reason where id = p_occupancy_id;
  if not exists (select 1 from public.occupancies
                 where occupant_id = v_occ.occupant_id and (end_date is null or end_date >= current_date)) then
    update public.occupants set status = 'former' where id = v_occ.occupant_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tasks: completing a recurring task schedules the next instance
-- ---------------------------------------------------------------------
create or replace function public.complete_task(p_task_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks%rowtype;
  v_next_due date;
  v_next_id uuid;
begin
  select * into t from public.tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('tasks.manage', t.property_id);
  if t.status = 'done' then return null; end if;

  update public.tasks set status = 'done', completed_at = now(), completed_by = auth.uid(),
         series_id = coalesce(series_id, case when recurrence <> 'none' then id end)
   where id = p_task_id;

  if t.recurrence <> 'none' then
    v_next_due := case t.recurrence
      when 'daily'   then t.due_date + t.recurrence_interval
      when 'weekly'  then t.due_date + 7 * t.recurrence_interval
      when 'monthly' then (t.due_date + make_interval(months => t.recurrence_interval))::date
    end;
    insert into public.tasks (property_id, series_id, title, description, task_type, priority, status, assigned_to,
                              room_id, due_date, recurrence, recurrence_interval)
    values (t.property_id, coalesce(t.series_id, t.id), t.title, t.description, t.task_type, t.priority, 'todo',
            t.assigned_to, t.room_id, v_next_due, t.recurrence, t.recurrence_interval)
    on conflict on constraint tasks_series_due_unique do nothing
    returning id into v_next_id;
  end if;
  return v_next_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Maintenance status changes always write a progress record
-- ---------------------------------------------------------------------
create or replace function public.set_maintenance_status(
  p_request_id uuid, p_status text, p_note text, p_completed_date date default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.maintenance_requests%rowtype;
begin
  select * into m from public.maintenance_requests where id = p_request_id for update;
  if not found then raise exception 'Maintenance request not found.' using errcode = 'P0002'; end if;
  perform public.require_permission('maintenance.manage', m.property_id);
  if p_note is null or length(trim(p_note)) = 0 then
    raise exception 'A progress note is required.' using errcode = '22023';
  end if;

  update public.maintenance_requests
     set status = p_status,
         completed_date = case when p_status = 'completed' then coalesce(p_completed_date, current_date) else null end
   where id = p_request_id;
  insert into public.maintenance_updates (request_id, status_from, status_to, note)
  values (p_request_id, m.status, p_status, p_note);
end;
$$;

-- ---------------------------------------------------------------------
-- In-app notifications for the calling administrator (deduplicated)
-- ---------------------------------------------------------------------
create or replace function public.refresh_notifications(p_property_id uuid)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count int := 0;
  v_rows int;
  v_days int;
begin
  if v_uid is null or not public.has_permission('dashboard.view', p_property_id) then
    return 0;
  end if;

  -- Bills due soon / overdue (house must pay provider)
  if public.has_permission('bills.view', p_property_id) then
    select coalesce((select days_before from public.notification_preferences where profile_id = v_uid and type = 'bill_due' and enabled), 3)
      into v_days;
    if coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'bill_due'), true) then
      insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
      select v_uid, b.property_id, 'bill_due', 'Bill due ' || to_char(b.due_date, 'DD Mon'),
             b.title || ' · RM ' || to_char(b.amount, 'FM999,999,990.00'), '/bills/' || b.id, 'bill', b.id,
             'bill_due:' || b.id
      from public.bills b
      where b.property_id = p_property_id and b.status <> 'void' and b.provider_payment_status = 'unpaid'
        and b.due_date between current_date and current_date + v_days
      on conflict (profile_id, dedupe_key) do nothing;
      get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    end if;
    if coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'bill_overdue'), true) then
      insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
      select v_uid, b.property_id, 'bill_overdue', 'Bill overdue',
             b.title || ' was due ' || to_char(b.due_date, 'DD Mon YYYY'), '/bills/' || b.id, 'bill', b.id,
             'bill_overdue:' || b.id
      from public.bills b
      where b.property_id = p_property_id and b.status <> 'void' and b.provider_payment_status = 'unpaid'
        and b.due_date < current_date
      on conflict (profile_id, dedupe_key) do nothing;
      get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    end if;
  end if;

  -- Occupant balances overdue (one per occupant per ISO week)
  if public.has_permission('payments.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'payment'), true) then
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, ob.property_id, 'payment', 'Overdue balance: ' || ob.full_name,
           'RM ' || to_char(ob.overdue, 'FM999,999,990.00') || ' overdue', '/occupants/' || ob.occupant_id,
           'occupant', ob.occupant_id, 'payment_overdue:' || ob.occupant_id || ':' || to_char(current_date, 'IYYY-IW')
    from public.v_occupant_balances ob
    where ob.property_id = p_property_id and ob.overdue > 0
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  -- Tasks assigned to me (or unassigned) due soon
  if public.has_permission('tasks.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'task_due'), true) then
    select coalesce((select days_before from public.notification_preferences where profile_id = v_uid and type = 'task_due'), 1) into v_days;
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, t.property_id, 'task_due',
           case when t.due_date < current_date then 'Task overdue' else 'Task due ' || to_char(t.due_date, 'DD Mon') end,
           t.title, '/tasks?task=' || t.id, 'task', t.id, 'task_due:' || t.id || ':' || t.due_date
    from public.tasks t
    where t.property_id = p_property_id and t.status not in ('done','cancelled') and t.due_date is not null
      and t.due_date <= current_date + v_days and (t.assigned_to = v_uid or t.assigned_to is null)
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  -- Maintenance: urgent/high open requests and scheduled visits
  if public.has_permission('maintenance.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'maintenance'), true) then
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, m.property_id, 'maintenance',
           case when m.scheduled_date is not null and m.scheduled_date between current_date and current_date + 1
                then 'Maintenance visit ' || to_char(m.scheduled_date, 'DD Mon')
                else initcap(m.priority) || ' maintenance open' end,
           m.title, '/maintenance/' || m.id, 'maintenance', m.id,
           'maintenance:' || m.id || ':' || coalesce(m.scheduled_date::text, m.priority)
    from public.maintenance_requests m
    where m.property_id = p_property_id and m.status not in ('completed','cancelled')
      and (m.priority in ('urgent','high') or m.scheduled_date between current_date and current_date + 1)
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  -- Documents expiring
  if public.has_permission('documents.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'document_expiry'), true) then
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, d.property_id, 'document_expiry',
           case when d.expiry_date < current_date then 'Document expired' else 'Document expiring ' || to_char(d.expiry_date, 'DD Mon YYYY') end,
           d.title, '/documents?doc=' || d.id, 'document', d.id, 'doc_expiry:' || d.id || ':' || d.expiry_date
    from public.documents d
    where d.property_id = p_property_id and d.deleted_at is null and d.expiry_date is not null
      and d.expiry_date <= current_date + coalesce(d.reminder_days_before, 30)
      and d.expiry_date >= current_date - 30
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  -- Warranties expiring within 30 days
  if public.has_permission('inventory.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'warranty_expiry'), true) then
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, a.property_id, 'warranty_expiry', 'Warranty expiring ' || to_char(a.warranty_expiry, 'DD Mon YYYY'),
           a.name, '/inventory/' || a.id, 'asset', a.id, 'warranty:' || a.id || ':' || a.warranty_expiry
    from public.assets a
    where a.property_id = p_property_id and a.condition <> 'disposed' and a.warranty_expiry is not null
      and a.warranty_expiry between current_date and current_date + 30
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  -- Event reminders: occurrences in the next 7 days whose reminder time has passed
  if public.has_permission('calendar.view', p_property_id)
     and coalesce((select enabled from public.notification_preferences where profile_id = v_uid and type = 'event_reminder'), true) then
    insert into public.notifications (profile_id, property_id, type, title, body, link, entity_type, entity_id, dedupe_key)
    select v_uid, e.property_id, 'event_reminder', 'Upcoming: ' || e.title,
           to_char(occ.at at time zone 'Asia/Kuala_Lumpur', 'Dy DD Mon, HH24:MI'), '/calendar', 'event', e.id,
           'event:' || e.id || ':' || occ.at || ':' || er.minutes_before
    from public.house_events e
    join public.event_reminders er on er.event_id = e.id
    cross join lateral (
      select e.start_at + case e.recurrence
               when 'daily'   then make_interval(days   => g * e.recurrence_interval)
               when 'weekly'  then make_interval(days   => 7 * g * e.recurrence_interval)
               when 'monthly' then make_interval(months => g * e.recurrence_interval)
               when 'yearly'  then make_interval(years  => g * e.recurrence_interval)
               else interval '0' end as at
      from generate_series(0, case when e.recurrence = 'none' then 0 else 1000 end) g
    ) occ
    where e.property_id = p_property_id
      and occ.at between now() and now() + interval '7 days'
      and (e.recurrence_until is null or occ.at::date <= e.recurrence_until)
      and now() >= occ.at - make_interval(mins => er.minutes_before)
    on conflict (profile_id, dedupe_key) do nothing;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  end if;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- Administrator account lifecycle
-- ---------------------------------------------------------------------
-- Called by an invited administrator after setting their password
create or replace function public.activate_my_profile(p_full_name text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '28000'; end if;
  perform set_config('homebase.system_op', 'on', true);
  update public.profiles
     set status = 'active', full_name = coalesce(nullif(trim(p_full_name), ''), full_name), last_seen_at = now()
   where id = auth.uid() and status = 'invited';
  perform set_config('homebase.system_op', '', true);
end;
$$;

create or replace function public.touch_last_seen()
returns void language sql security definer set search_path = '' as $$
  update public.profiles set last_seen_at = now() where id = auth.uid();
$$;

-- One-time bootstrap of the first Owner. Run from the SQL editor (service role)
-- after creating the user in Supabase Auth. Not executable by app users.
create or replace function public.bootstrap_owner(p_email text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.profiles where email = lower(p_email);
  if v_id is null then
    raise exception 'No auth user with email %. Create the user in Supabase Auth first.', p_email;
  end if;
  perform set_config('homebase.system_op', 'on', true);
  update public.profiles set status = 'active' where id = v_id;
  insert into public.role_assignments (profile_id, role_id, property_id)
  select v_id, id, null from public.roles where key = 'owner'
  on conflict on constraint role_assignments_unique do nothing;
end;
$$;

-- ---------------------------------------------------------------------
-- Function privileges: nothing for anon; internal helpers not callable
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_owner(text) from authenticated;
revoke execute on function public._lock_occupant(uuid) from authenticated;
revoke execute on function public._validate_targets(uuid, jsonb) from authenticated;
revoke execute on function public._next_receipt_number(text, date) from authenticated;
revoke execute on function public._set_reason(text) from authenticated;
