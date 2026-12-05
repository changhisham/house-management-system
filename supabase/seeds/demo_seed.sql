-- =====================================================================
-- HomeBase · DEMO SEED DATA  (never run against production)
--
-- Creates one demo property "[DEMO] Taman Desa Residence" with rooms,
-- occupants (incl. a move-out and mid-month move-in), three months of
-- bills with finalized allocations, payments (incl. partial, overpayment
-- credit and a reversed transfer), expenses, maintenance, inventory,
-- tasks and events. Dates are relative to the day it is run.
--
-- Run (local):   psql "$DATABASE_URL" -f supabase/seeds/demo_seed.sql
-- Remove:        psql "$DATABASE_URL" -f supabase/seeds/demo_reset.sql
-- The property is tagged with system_settings key 'demo_data' = true.
-- =====================================================================

do $$
declare
  v_prop uuid;
  v_today date := current_date;
  m0 date := (date_trunc('month', current_date) - interval '3 months')::date;  -- oldest full month
  r_master uuid; r_two uuid; r_three uuid; r_four uuid; r_small uuid;
  o_aiman uuid; o_mei uuid; o_priya uuid; o_daniel uuid; o_farah uuid; o_hafiz uuid;
  c_tnb uuid; c_water uuid; c_net uuid; c_iwk uuid;
  e_clean uuid; e_repairs uuid; e_supplies uuid; e_appl uuid;
  k_plumb uuid; k_air uuid; k_clean uuid;
  a_fridge uuid; a_washer uuid; a_air1 uuid; a_air2 uuid; a_heater uuid;
  m_sink uuid; m_air uuid; m_wardrobe uuid;
  x_sink uuid;
  rule_tnb uuid; rule_water uuid; rule_net uuid; rule_iwk uuid;
  v_b record;
  v_bill uuid;
  v_alloc uuid;
  v_sum_days int;
  v_total_cents bigint;
  v_assigned bigint;
  v_line record;
  v_i int;
  v_pay uuid;
  v_month date;
  v_tnb numeric[] := array[312.40, 356.85, 289.10];
  v_water numeric[] := array[41.20, 47.55, 44.80];
begin
  perform set_config('homebase.audit_reason', 'Demo seed', true);

  insert into public.properties (name, address_line1, city, state, postcode, notes)
  values ('[DEMO] Taman Desa Residence', '12, Jalan Desa Utama 3', 'Kuala Lumpur', 'W.P. Kuala Lumpur', '58100',
          'Double-storey terrace, 5 rooms. Demo data.')
  returning id into v_prop;
  insert into public.system_settings (property_id, key, value) values (v_prop, 'demo_data', 'true');

  insert into public.rooms (property_id, name, floor, room_type, size_sqm, base_rent, max_occupants, has_attached_bathroom, features)
  values (v_prop, 'Master Bedroom', '1st floor', 'master', 18.5, 900, 1, true, '{aircon,wardrobe,queen bed}') returning id into r_master;
  insert into public.rooms (property_id, name, floor, room_type, size_sqm, base_rent, max_occupants, features)
  values (v_prop, 'Room 2', '1st floor', 'single', 12.0, 650, 1, '{aircon,wardrobe}') returning id into r_two;
  insert into public.rooms (property_id, name, floor, room_type, size_sqm, base_rent, max_occupants, features)
  values (v_prop, 'Room 3', '1st floor', 'single', 11.0, 600, 1, '{aircon,desk}') returning id into r_three;
  insert into public.rooms (property_id, name, floor, room_type, size_sqm, base_rent, max_occupants, features)
  values (v_prop, 'Room 4', 'Ground floor', 'single', 10.5, 550, 1, '{fan,desk}') returning id into r_four;
  insert into public.rooms (property_id, name, floor, room_type, size_sqm, base_rent, max_occupants, features)
  values (v_prop, 'Small Room', 'Ground floor', 'single', 8.0, 450, 1, '{fan}') returning id into r_small;

  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, emergency_contact_name, emergency_contact_phone, status)
  values (v_prop, 'Muhammad Aiman Hakim', 'Aiman', 'aiman.demo@example.com', '+60 12-345 6789', 'Software engineer', 'Hakim Rahman', '+60 13-222 1111', 'active') returning id into o_aiman;
  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, status)
  values (v_prop, 'Tan Mei Ling', 'Mei Ling', 'meiling.demo@example.com', '+60 16-555 0101', 'Accountant', 'active') returning id into o_mei;
  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, status)
  values (v_prop, 'Priya Rajendran', 'Priya', 'priya.demo@example.com', '+60 17-808 3030', 'Nurse', 'active') returning id into o_priya;
  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, status)
  values (v_prop, 'Daniel Wong Kah Wai', 'Daniel', 'daniel.demo@example.com', '+60 11-2020 4040', 'Postgraduate student', 'active') returning id into o_daniel;
  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, status)
  values (v_prop, 'Nur Farah Nadia', 'Farah', 'farah.demo@example.com', '+60 19-777 5050', 'Graphic designer', 'former') returning id into o_farah;
  insert into public.occupants (property_id, full_name, preferred_name, email, phone, occupation, status)
  values (v_prop, 'Hafiz Iskandar', 'Hafiz', 'hafiz.demo@example.com', '+60 14-909 6060', 'Sales executive', 'active') returning id into o_hafiz;

  insert into public.occupancies (property_id, occupant_id, room_id, start_date, rent_amount, deposit_amount)
  values (v_prop, o_aiman,  r_master, (m0 - interval '11 months')::date, 900, 1800),
         (v_prop, o_mei,    r_two,    (m0 - interval '7 months')::date, 650, 1300),
         (v_prop, o_priya,  r_three,  (m0 - interval '5 months')::date, 600, 1200),
         (v_prop, o_daniel, r_four,   (m0 + interval '1 month' + interval '14 days')::date, 550, 1100);
  insert into public.occupancies (property_id, occupant_id, room_id, start_date, end_date, rent_amount, deposit_amount, end_reason)
  values (v_prop, o_farah, r_small, (m0 - interval '9 months')::date, (m0 + interval '1 month' + interval '9 days')::date, 450, 900, 'Relocated for work');
  insert into public.occupancies (property_id, occupant_id, room_id, start_date, rent_amount, deposit_amount)
  values (v_prop, o_hafiz, r_small, (m0 + interval '2 months' + interval '4 days')::date, 450, 900);

  -- Custom arrangement: Aiman has the master room and pays 1.5 shares of electricity
  select id into c_tnb from public.bill_categories where code = 'tnb' and property_id is null;
  select id into c_water from public.bill_categories where code = 'water' and property_id is null;
  select id into c_net from public.bill_categories where code = 'internet' and property_id is null;
  select id into c_iwk from public.bill_categories where code = 'sewerage' and property_id is null;
  insert into public.occupant_contribution_rules (occupancy_id, bill_category_id, mode, value, notes)
  select id, c_tnb, 'weight', 1.5, 'Master room with attached bathroom and larger aircon'
  from public.occupancies where occupant_id = o_aiman;

  insert into public.allocation_templates (property_id, name, description, bill_category_id, method, proration, vacancy_policy)
  values (v_prop, 'Utilities · prorated equal', 'Equal split by days in residence; vacancies shared by occupants', null, 'equal', 'daily', 'redistribute'),
         (v_prop, 'Internet · owner covers vacancy', 'Occupants pay their days; vacant days covered by owner', c_net, 'equal', 'daily', 'owner_absorbs');

  insert into public.recurring_bill_rules (property_id, bill_category_id, name, provider, account_number, frequency, anchor_date, due_days_after_period, estimated_amount)
  values (v_prop, c_tnb, 'TNB electricity', 'Tenaga Nasional Berhad', '2200 1234 5678', 'monthly', m0, 21, 320) returning id into rule_tnb;
  insert into public.recurring_bill_rules (property_id, bill_category_id, name, provider, account_number, frequency, anchor_date, due_days_after_period, estimated_amount)
  values (v_prop, c_water, 'Air Selangor water', 'Air Selangor', '4100 9876 5432', 'monthly', m0, 21, 45) returning id into rule_water;
  insert into public.recurring_bill_rules (property_id, bill_category_id, name, provider, account_number, frequency, anchor_date, due_days_after_period, estimated_amount)
  values (v_prop, c_net, 'Unifi 300Mbps', 'TM Unifi', '1-UNIFI-778899', 'monthly', m0, 14, 139) returning id into rule_net;
  insert into public.recurring_bill_rules (property_id, bill_category_id, name, provider, account_number, frequency, anchor_date, due_days_after_period, estimated_amount)
  values (v_prop, c_iwk, 'IWK sewerage', 'Indah Water Konsortium', 'IWK-556677', 'quarterly', m0, 30, 24) returning id into rule_iwk;

  -- Three months of actual bills, linked to their recurring rule
  for v_i in 1..3 loop
    v_month := (m0 + make_interval(months => v_i - 1))::date;
    insert into public.bills (property_id, bill_category_id, recurring_rule_id, title, provider, account_number, reference,
                              period_start, period_end, issue_date, due_date, amount, status, provider_payment_status, provider_paid_date, provider_paid_method)
    values
      (v_prop, c_tnb, rule_tnb, 'TNB electricity · ' || to_char(v_month, 'Mon YYYY'), 'Tenaga Nasional Berhad', '2200 1234 5678', 'TNB-' || to_char(v_month, 'YYYYMM'),
       v_month, (v_month + interval '1 month' - interval '1 day')::date, (v_month + interval '1 month' + interval '2 days')::date,
       (v_month + interval '1 month' + interval '20 days')::date, v_tnb[v_i], 'open',
       case when v_i < 3 then 'paid' else 'unpaid' end, case when v_i < 3 then (v_month + interval '1 month' + interval '15 days')::date end,
       case when v_i < 3 then 'duitnow' end),
      (v_prop, c_water, rule_water, 'Air Selangor water · ' || to_char(v_month, 'Mon YYYY'), 'Air Selangor', '4100 9876 5432', 'AS-' || to_char(v_month, 'YYYYMM'),
       v_month, (v_month + interval '1 month' - interval '1 day')::date, (v_month + interval '1 month' + interval '3 days')::date,
       (v_month + interval '1 month' + interval '20 days')::date, v_water[v_i], 'open',
       case when v_i < 3 then 'paid' else 'unpaid' end, case when v_i < 3 then (v_month + interval '1 month' + interval '16 days')::date end,
       case when v_i < 3 then 'bank_transfer' end),
      (v_prop, c_net, rule_net, 'Unifi 300Mbps · ' || to_char(v_month, 'Mon YYYY'), 'TM Unifi', '1-UNIFI-778899', 'UNIFI-' || to_char(v_month, 'YYYYMM'),
       v_month, (v_month + interval '1 month' - interval '1 day')::date, v_month,
       (v_month + interval '14 days' + interval '1 month')::date, 139.00, 'open',
       case when v_i < 3 then 'paid' else 'unpaid' end, case when v_i < 3 then (v_month + interval '1 month' + interval '5 days')::date end,
       case when v_i < 3 then 'duitnow' end);
  end loop;
  insert into public.bills (property_id, bill_category_id, recurring_rule_id, title, provider, period_start, period_end, issue_date, due_date, amount, status)
  values (v_prop, c_iwk, rule_iwk, 'IWK sewerage · Q' || to_char(m0, 'Q YYYY'), 'Indah Water Konsortium', m0,
          (m0 + interval '3 months' - interval '1 day')::date, (m0 + interval '3 months')::date, (m0 + interval '4 months')::date, 24.00, 'open');

  -- Current-month estimated bills (draft) come from the recurring rules
  insert into public.bills (property_id, bill_category_id, recurring_rule_id, title, provider, account_number, period_start, period_end, due_date, amount, is_estimate, status)
  select v_prop, r.bill_category_id, r.id, r.name || ' · ' || to_char(date_trunc('month', v_today), 'Mon YYYY'), r.provider, r.account_number,
         date_trunc('month', v_today)::date, (date_trunc('month', v_today) + interval '1 month' - interval '1 day')::date,
         (date_trunc('month', v_today) + interval '1 month' - interval '1 day')::date + r.due_days_after_period, r.estimated_amount, true, 'draft'
  from public.recurring_bill_rules r where r.property_id = v_prop and r.frequency = 'monthly';

  -- Finalize allocations for all non-estimate bills: prorated equal split by
  -- eligible days × weight, exact cents via largest remainder.
  for v_b in select * from public.bills where property_id = v_prop and status = 'open' order by period_start loop
    insert into public.bill_allocations (bill_id, method, proration, vacancy_policy, owner_remainder, notes)
    values (v_b.id, 'equal', 'daily', 'redistribute', 0, 'Demo: prorated equal split')
    returning id into v_alloc;

    create temp table if not exists _demo_lines (occupant_id uuid, occupancy_id uuid, room_id uuid, days int, weight numeric,
                                                 w numeric, cents bigint, rem numeric) on commit drop;
    truncate _demo_lines;
    insert into _demo_lines (occupant_id, occupancy_id, room_id, days, weight)
    select o.occupant_id, o.id, o.room_id,
           (least(coalesce(o.end_date, v_b.period_end), v_b.period_end) - greatest(o.start_date, v_b.period_start) + 1),
           coalesce((select cr.value from public.occupant_contribution_rules cr
                     where cr.occupancy_id = o.id and cr.mode = 'weight' and cr.bill_category_id = v_b.bill_category_id), 1)
    from public.occupancies o
    where o.property_id = v_prop and o.start_date <= v_b.period_end and (o.end_date is null or o.end_date >= v_b.period_start);

    update _demo_lines set w = days * weight * 1000;
    select sum(w) into v_sum_days from _demo_lines;
    v_total_cents := (v_b.amount * 100)::bigint;
    update _demo_lines set cents = floor(v_total_cents * w / v_sum_days), rem = mod((v_total_cents * w)::numeric, v_sum_days);
    select sum(cents) into v_assigned from _demo_lines;
    for v_line in select ctid from _demo_lines order by rem desc limit (v_total_cents - v_assigned) loop
      update _demo_lines set cents = cents + 1 where ctid = v_line.ctid;
    end loop;

    insert into public.bill_allocation_lines (allocation_id, occupant_id, occupancy_id, room_id, basis_value, eligible_days, period_days, amount)
    select v_alloc, occupant_id, occupancy_id, room_id, weight, days, (v_b.period_end - v_b.period_start + 1), cents / 100.0
    from _demo_lines;

    update public.bill_allocations set status = 'finalized', finalized_at = v_b.issue_date::timestamptz where id = v_alloc;
  end loop;

  -- Payments: everyone pays each finalized line in full before due date, except
  --   * Daniel pays only half of his most recent month
  --   * Hafiz has not paid the latest month yet
  --   * Priya overpays her latest month by RM 20 (held as credit)
  --   * Mei Ling's latest transfer bounced and was reversed
  for v_line in
    select l.occupant_id, min(b.due_date) as due_date, b.period_start,
           sum(l.amount) as total, array_agg(l.id) as line_ids, array_agg(l.amount) as amounts
    from public.bill_allocation_lines l
    join public.bill_allocations a on a.id = l.allocation_id and a.status = 'finalized'
    join public.bills b on b.id = a.bill_id
    where b.property_id = v_prop
    group by l.occupant_id, b.period_start
    order by b.period_start
  loop
    continue when v_line.occupant_id = o_hafiz and v_line.period_start = (m0 + interval '2 months')::date;
    if v_line.occupant_id = o_daniel and v_line.period_start = (m0 + interval '2 months')::date then
      insert into public.payments (property_id, occupant_id, amount, payment_method, reference, paid_at, receipt_number, notes)
      values (v_prop, o_daniel, round(v_line.amounts[1] / 2, 2), 'duitnow', 'DN' || to_char(v_line.due_date, 'YYMMDD') || 'DW',
              least(v_line.due_date - 3, v_today), public._next_receipt_number('RCPT', least(v_line.due_date - 3, v_today)), 'Partial payment, balance next week')
      returning id into v_pay;
      insert into public.payment_allocations (payment_id, allocation_line_id, amount)
      values (v_pay, v_line.line_ids[1], round(v_line.amounts[1] / 2, 2));
      continue;
    end if;

    insert into public.payments (property_id, occupant_id, amount, payment_method, reference, paid_at, receipt_number)
    values (v_prop, v_line.occupant_id,
            v_line.total + case when v_line.occupant_id = o_priya and v_line.period_start = (m0 + interval '2 months')::date then 20 else 0 end,
            case when v_line.occupant_id in (o_aiman, o_mei) then 'bank_transfer' when v_line.occupant_id = o_priya then 'duitnow' else 'cash' end,
            case when v_line.occupant_id in (o_aiman, o_mei, o_priya) then 'TRX' || upper(substr(md5(v_line.occupant_id::text || v_line.due_date), 1, 8)) end,
            least(v_line.due_date - 5, v_today), public._next_receipt_number('RCPT', least(v_line.due_date - 5, v_today)))
    returning id into v_pay;
    for v_i in 1..array_length(v_line.line_ids, 1) loop
      insert into public.payment_allocations (payment_id, allocation_line_id, amount) values (v_pay, v_line.line_ids[v_i], v_line.amounts[v_i]);
    end loop;
    if v_line.occupant_id = o_priya and v_line.period_start = (m0 + interval '2 months')::date then
      insert into public.credit_balances (property_id, occupant_id, entry_type, amount, payment_id, reason)
      values (v_prop, o_priya, 'overpayment', 20, v_pay, 'Overpayment held as credit');
    end if;
    if v_line.occupant_id = o_mei and v_line.period_start = (m0 + interval '2 months')::date then
      perform set_config('homebase.audit_reason', 'Bank transfer bounced', true);
      insert into public.payments (property_id, occupant_id, kind, reverses_payment_id, amount, payment_method, reference, paid_at, receipt_number, reason)
      values (v_prop, o_mei, 'reversal', v_pay, -v_line.total, 'bank_transfer', 'Bounced', least(v_line.due_date - 2, v_today),
              public._next_receipt_number('REV', least(v_line.due_date - 2, v_today)), 'Bank transfer bounced')
      returning id into v_alloc;
      insert into public.payment_allocations (payment_id, allocation_line_id, amount, reverses_allocation_id)
      select v_alloc, pa.allocation_line_id, -pa.amount, pa.id from public.payment_allocations pa where pa.payment_id = v_pay;
      perform set_config('homebase.audit_reason', 'Demo seed', true);
    end if;
  end loop;

  -- Contractors, inventory, maintenance, expenses
  insert into public.contractors (property_id, name, company, trade, phone, rating, notes)
  values (v_prop, 'Ah Seng', 'Ah Seng Plumbing Works', 'Plumbing', '+60 12-660 1234', 5, 'Fast, fair pricing') returning id into k_plumb;
  insert into public.contractors (property_id, name, company, trade, phone, email, rating)
  values (v_prop, 'Ravi', 'CoolAir Aircond Services', 'Air-conditioning', '+60 16-330 9876', 'service@coolair.example.com', 4) returning id into k_air;
  insert into public.contractors (property_id, name, company, trade, phone, rating)
  values (v_prop, 'Kak Ros', 'Kemas Home Cleaning', 'Cleaning', '+60 13-440 5566', 5) returning id into k_clean;

  insert into public.assets (property_id, room_id, name, category, brand, model, serial_number, purchase_date, purchase_price, vendor, warranty_expiry, condition)
  values (v_prop, null, 'Refrigerator', 'appliance', 'Samsung', 'RT38CG6420S9', 'SN-RT38-0098812', (v_today - 700), 2199.00, 'Senheng', (v_today + 25), 'good') returning id into a_fridge;
  insert into public.assets (property_id, room_id, name, category, brand, model, serial_number, purchase_date, purchase_price, vendor, warranty_expiry, condition)
  values (v_prop, null, 'Washing machine', 'appliance', 'LG', 'FV1410S4W', 'LG-FV14-55120', (v_today - 900), 1899.00, 'Harvey Norman', (v_today - 170), 'fair') returning id into a_washer;
  insert into public.assets (property_id, room_id, name, category, brand, model, serial_number, purchase_date, purchase_price, warranty_expiry, condition)
  values (v_prop, r_master, 'Air conditioner 1.5HP', 'appliance', 'Daikin', 'FTKF35C', 'DK-35C-77812', (v_today - 1100), 1650.00, (v_today + 360), 'good') returning id into a_air1;
  insert into public.assets (property_id, room_id, name, category, brand, model, serial_number, purchase_date, purchase_price, warranty_expiry, condition)
  values (v_prop, r_two, 'Air conditioner 1.0HP', 'appliance', 'Panasonic', 'CS-PU9XKH', 'PN-9XK-11223', (v_today - 800), 1199.00, (v_today + 300), 'good') returning id into a_air2;
  insert into public.assets (property_id, room_id, name, category, brand, model, serial_number, purchase_date, purchase_price, condition)
  values (v_prop, r_master, 'Water heater', 'fixture', 'Joven', 'SA10', 'JV-SA10-3341', (v_today - 1500), 399.00, 'good') returning id into a_heater;
  insert into public.assets (property_id, room_id, name, category, brand, purchase_date, purchase_price, condition, notes)
  values (v_prop, null, '3-seater fabric sofa', 'furniture', 'IKEA', (v_today - 1300), 1299.00, 'fair', 'Living room'),
         (v_prop, r_three, 'Study desk & chair', 'furniture', 'Lazada', (v_today - 400), 289.00, 'good', null),
         (v_prop, null, 'Wi-Fi router', 'electronics', 'TP-Link', (v_today - 500), 329.00, 'good', 'Unifi-supplied mesh node');

  insert into public.maintenance_requests (property_id, room_id, contractor_id, reported_by_occupant_id, title, description, category, priority, status,
                                           reported_date, scheduled_date, completed_date, cost_estimate)
  values (v_prop, null, k_plumb, o_mei, 'Leaking kitchen sink trap', 'Water pooling under the sink cabinet; trap seal worn.', 'plumbing', 'high', 'completed',
          (v_today - 40), (v_today - 38), (v_today - 38), 150.00) returning id into m_sink;
  insert into public.maintenance_requests (property_id, room_id, asset_id, contractor_id, title, description, category, priority, status, reported_date, scheduled_date, cost_estimate)
  values (v_prop, r_master, a_air1, k_air, 'Half-yearly aircon servicing', 'Chemical wash for 2 units (Master, Room 2).', 'aircon', 'medium', 'scheduled',
          (v_today - 6), (v_today + 1), 240.00) returning id into m_air;
  insert into public.maintenance_requests (property_id, room_id, reported_by_occupant_id, title, description, category, priority, status, reported_date)
  values (v_prop, r_four, o_daniel, 'Wardrobe door hinge broken', 'Left door hanging loose.', 'structural', 'low', 'reported', (v_today - 2)) returning id into m_wardrobe;
  insert into public.maintenance_requests (property_id, title, description, category, priority, status, reported_date)
  values (v_prop, 'Ant infestation near kitchen', 'Trail of ants along back door.', 'pest', 'urgent', 'reported', (v_today - 1));

  insert into public.maintenance_updates (request_id, status_from, status_to, note, created_at) values
    (m_sink, null, 'reported', 'Reported by Mei Ling via WhatsApp.', (v_today - 40)::timestamptz),
    (m_sink, 'reported', 'scheduled', 'Ah Seng confirmed visit.', (v_today - 39)::timestamptz),
    (m_sink, 'scheduled', 'completed', 'Replaced P-trap and seal. Tested, no leak.', (v_today - 38)::timestamptz),
    (m_air, null, 'scheduled', 'Booked CoolAir for chemical wash.', (v_today - 5)::timestamptz),
    (m_wardrobe, null, 'reported', 'Logged from house group chat.', (v_today - 2)::timestamptz);

  select id into e_clean from public.expense_categories where code = 'cleaning' and property_id is null;
  select id into e_repairs from public.expense_categories where code = 'repairs' and property_id is null;
  select id into e_supplies from public.expense_categories where code = 'supplies' and property_id is null;
  select id into e_appl from public.expense_categories where code = 'appliances' and property_id is null;

  insert into public.expenses (property_id, expense_category_id, maintenance_request_id, contractor_id, vendor, description, expense_date, amount, payment_method, reference)
  values (v_prop, e_repairs, m_sink, k_plumb, 'Ah Seng Plumbing Works', 'Kitchen sink trap replacement (parts + labour)', (v_today - 38), 180.00, 'cash', 'INV-AS-2291')
  returning id into x_sink;
  for v_i in 0..2 loop
    insert into public.expenses (property_id, expense_category_id, contractor_id, vendor, description, expense_date, amount, payment_method)
    values (v_prop, e_clean, k_clean, 'Kemas Home Cleaning', 'Monthly common-area deep clean', (m0 + make_interval(months => v_i) + interval '24 days')::date, 160.00, 'duitnow');
  end loop;
  insert into public.expenses (property_id, expense_category_id, vendor, description, expense_date, amount, payment_method, reference)
  values (v_prop, e_supplies, 'Mydin', 'Toilet paper, detergent, bin bags', (v_today - 20), 68.45, 'cash', null),
         (v_prop, e_supplies, 'Watsons', 'Hand soap refills, sponges', (v_today - 55), 32.70, 'cash', null),
         (v_prop, e_appl, 'Senheng', 'Replacement kettle for kitchen', (v_today - 75), 89.00, 'bank_transfer', 'SH-449120');

  insert into public.asset_maintenance (asset_id, service_date, description, contractor_id, maintenance_request_id, next_service_date)
  values (a_air1, (v_today - 185), 'General servicing and gas top-up', k_air, null, (v_today + 1)),
         (a_washer, (v_today - 120), 'Drum cleaning, replaced inlet hose', null, null, null);

  -- Tasks & chores
  insert into public.tasks (property_id, title, description, task_type, priority, status, due_date, recurrence, recurrence_interval, room_id)
  values (v_prop, 'Take out recycling bins', 'Bins out Tuesday night for Wednesday pickup', 'chore', 'medium', 'todo', (v_today + ((9 - extract(isodow from v_today)::int) % 7)), 'weekly', 1, null),
         (v_prop, 'Clean aircon filters', 'All rooms — rinse and dry filters', 'chore', 'low', 'todo', (date_trunc('month', v_today) + interval '1 month')::date, 'monthly', 1, null),
         (v_prop, 'Follow up Daniel''s partial payment', 'Remaining balance for last month''s utilities', 'task', 'high', 'todo', (v_today + 2), 'none', 1, null),
         (v_prop, 'Get quotation for wardrobe hinge', null, 'task', 'medium', 'in_progress', (v_today + 4), 'none', 1, r_four),
         (v_prop, 'Renew house insurance', 'Policy renewal due — compare 2 quotes', 'task', 'urgent', 'todo', (v_today - 1), 'none', 1, null),
         (v_prop, 'Pest control booking', 'Book for ant problem', 'task', 'high', 'todo', (v_today + 1), 'none', 1, null);

  update public.tasks set series_id = id where property_id = v_prop and recurrence <> 'none';

  -- Calendar
  insert into public.house_events (property_id, title, description, event_type, start_at, end_at, recurrence, recurrence_interval, location)
  values (v_prop, 'Monthly house meeting', 'Bills review and house matters', 'meeting',
          (date_trunc('month', v_today)::date + 27 + time '21:00')::timestamp at time zone 'Asia/Kuala_Lumpur',
          (date_trunc('month', v_today)::date + 27 + time '22:00')::timestamp at time zone 'Asia/Kuala_Lumpur',
          'monthly', 1, 'Living room');
  insert into public.house_events (property_id, title, description, event_type, start_at, end_at, location)
  values (v_prop, 'CoolAir aircon service visit', 'Master + Room 2', 'maintenance',
          (v_today + 1 + time '10:00')::timestamp at time zone 'Asia/Kuala_Lumpur', (v_today + 1 + time '12:00')::timestamp at time zone 'Asia/Kuala_Lumpur', null),
         (v_prop, 'Room viewing — prospective tenant', 'For Small Room waitlist', 'viewing',
          (v_today + 3 + time '18:30')::timestamp at time zone 'Asia/Kuala_Lumpur', (v_today + 3 + time '19:00')::timestamp at time zone 'Asia/Kuala_Lumpur', null),
         (v_prop, 'Quarterly fire extinguisher check', null, 'inspection',
          (v_today + 12 + time '09:00')::timestamp at time zone 'Asia/Kuala_Lumpur', (v_today + 12 + time '09:30')::timestamp at time zone 'Asia/Kuala_Lumpur', null);
  insert into public.event_reminders (event_id, minutes_before)
  select id, 1440 from public.house_events where property_id = v_prop;
end $$;
