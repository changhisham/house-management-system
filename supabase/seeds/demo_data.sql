-- =====================================================================
-- HomeBase · DEMO DATA (development only — never run in production)
--
-- Builds a demo house (money, chores, rotations, events, notices, remarks, repairs, inventory) for three existing users:
--   aiman@demo.homebase.test (owner), ben@demo.homebase.test, chloe@demo.homebase.test
-- Create those users first (supabase/seeds/demo_users.sql does it on a
-- local/dev Supabase project). Everything is created through the same
-- RPCs the app uses, impersonating each user, so all rules apply.
-- Safe to re-run: it does nothing if the demo house already exists.
-- =====================================================================
do $$
declare
  ua uuid; ub uuid; uc uuid;
  h uuid; ma uuid; mb uuid; mc uuid;
  tok text;
  cat_tnb uuid; cat_water uuid; cat_net uuid; cat_iwk uuid;
  cat_groc uuid; cat_clean uuid; cat_water2 uuid; cat_equip uuid;
  rent_nov uuid; rent_dec uuid; bill uuid; e uuid;
  rot_bin uuid; rot_bath uuid; rot_mop uuid; ch uuid; ev uuid; cm uuid; nt uuid; iss uuid; rk uuid; item uuid;
  friday date := public.kl_today() + ((5 - extract(isodow from public.kl_today())::int + 7) % 7);
  this_month date := date_trunc('month', public.kl_today())::date;
  last_month date := (date_trunc('month', public.kl_today()) - interval '1 month')::date;
begin
  select id into ua from auth.users where email = 'aiman@demo.homebase.test';
  select id into ub from auth.users where email = 'ben@demo.homebase.test';
  select id into uc from auth.users where email = 'chloe@demo.homebase.test';
  if ua is null or ub is null or uc is null then
    raise exception 'Create the three demo users first (see supabase/seeds/demo_users.sql).';
  end if;
  if exists (select 1 from public.household_members where user_id = ua and status = 'active') then
    raise notice 'Demo house already exists — nothing to do.';
    return;
  end if;

  update public.profiles set display_name = 'Aiman', full_name = 'Aiman Hakim', phone = '+60 12-345 6789' where id = ua;
  update public.profiles set display_name = 'Ben', full_name = 'Benjamin Tan', phone = '+60 16-222 3344' where id = ub;
  update public.profiles set display_name = 'Chloe', full_name = 'Chloe Lim' where id = uc;

  -- Aiman creates the house and invites the others.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  h := public.create_household('Jalan Kuching House', 'Jalan Kuching, Kuala Lumpur');
  select token into tok from public.create_invitation(h, 'ben@demo.homebase.test');
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.accept_invitation(tok);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  select token into tok from public.create_invitation(h, 'chloe@demo.homebase.test');
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.accept_invitation(tok);

  select id into ma from public.household_members where household_id = h and user_id = ua;
  select id into mb from public.household_members where household_id = h and user_id = ub;
  select id into mc from public.household_members where household_id = h and user_id = uc;
  select id into cat_tnb from public.bill_categories where household_id = h and name = 'Electricity (TNB)';
  select id into cat_water from public.bill_categories where household_id = h and name = 'Water';
  select id into cat_net from public.bill_categories where household_id = h and name = 'Internet';
  select id into cat_iwk from public.bill_categories where household_id = h and name = 'Sewerage (IWK)';
  select id into cat_groc from public.expense_categories where household_id = h and name = 'Groceries';
  select id into cat_clean from public.expense_categories where household_id = h and name = 'Cleaning supplies';
  select id into cat_water2 from public.expense_categories where household_id = h and name = 'Drinking water';
  select id into cat_equip from public.expense_categories where household_id = h and name = 'Household equipment';

  -- Usual rent shares: master room pays more.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.update_member(ma, 950.00, null, null);
  perform public.update_member(mb, 800.00, null, null);
  perform public.update_member(mc, 750.00, null, null);

  -- Last month's rent: fully collected and paid → settled.
  rent_nov := public.create_rent_period(h, last_month, 2500.00, last_month + 4, ma, array[ma, mb, mc], array[950.00, 800.00, 750.00]);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_transfer(h, mb, ma, 800.00, last_month + 2, 'duitnow', 'Rent', null, null, null);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.record_transfer(h, mc, ma, 400.00, last_month + 2, 'bank_transfer', 'Rent part 1', null, null, null);
  perform public.record_transfer(h, mc, ma, 350.00, last_month + 6, 'bank_transfer', 'Rent part 2', null, null, null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.record_rent_payment(rent_nov, ma, 2500.00, last_month + 4, 'bank_transfer', 'RENT-' || to_char(last_month, 'YYYYMM'), null, null);

  -- This month's rent: Ben has paid, Chloe has paid half, landlord not yet paid.
  rent_dec := public.create_rent_period(h, this_month, 2500.00, this_month + 4, ma, array[ma, mb, mc], array[950.00, 800.00, 750.00]);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_transfer(h, mb, ma, 800.00, public.kl_today(), 'duitnow', 'Rent', null, null, null);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.record_transfer(h, mc, ma, 375.00, public.kl_today(), 'tng', 'Half rent, rest on payday', null, null, null);

  -- Bills.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.create_bill(h, cat_tnb, 'TNB ' || to_char(last_month, 'FMMonth'), 186.40, 'equal', array[ma, mb, mc], null,
    'Tenaga Nasional', last_month + 27, last_month, (this_month - 1), null, ma, last_month + 25, 'autodebit', null, null);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.create_bill(h, cat_water, 'Air Selangor ' || to_char(last_month, 'FMMonth'), 42.60, 'equal', array[ma, mb, mc], null,
    'Air Selangor', last_month + 20, last_month, (this_month - 1), null, mb, last_month + 18, 'duitnow', null, null);
  -- Internet split by usage: Chloe works from home.
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.create_bill(h, cat_net, 'Unifi 300Mbps', 139.00, 'percentage', array[ma, mb, mc], array[3000, 3000, 4000],
    'Unifi', this_month + 14, this_month, (this_month + interval '1 month' - interval '1 day')::date, 'Chloe uses it most for WFH', null, null, null, null, null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.create_bill(h, cat_iwk, 'IWK quarterly', 24.00, 'equal', array[ma, mb, mc], null, 'Indah Water', public.kl_today() + 2, null, null, null, null, null, null, null, null);

  -- Shared expenses.
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.record_expense(h, cat_groc, 'Weekly groceries', 123.45, public.kl_today() - 6, mc, 'equal', array[ma, mb, mc], null, 'Jaya Grocer', null, null);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_expense(h, cat_clean, 'Floor cleaner, sponges, bin bags', 58.90, public.kl_today() - 4, mb, 'equal', array[ma, mb, mc], null, 'Mr DIY', null, null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.record_expense(h, cat_water2, 'Water dispenser refill x4', 32.00, public.kl_today() - 3, ma, 'custom', array[ma, mb, mc], array[8.00, 8.00, 16.00], null, 'Chloe takes two bottles to work', null);
  perform public.record_expense(h, cat_equip, 'New rice cooker', 189.00, public.kl_today() - 10, ma, 'equal', array[ma, mb, mc], null, 'Harvey Norman', null, null);

  -- A partial repayment for the TNB bill.
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_transfer(h, mb, ma, 40.00, public.kl_today() - 1, 'duitnow', null, 'For TNB', null, null);

  -- Chores: three rotations with some history, and a few one-off jobs.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  rot_bin := public.create_chore_rotation(h, 'Take out the garbage', 'weekly', public.kl_today() - 14, array[ma, mb, mc], 1,
    'Kitchen bin + recycling to the bin centre. Collection is Tuesday morning.', 'garbage', 'medium', null);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  rot_bath := public.create_chore_rotation(h, 'Clean the bathroom', 'weekly', public.kl_today() - 10, array[mb, mc, ma], 1,
    'Sink, toilet, shower screen and floor. Supplies are under the sink.', 'bathroom', 'high', null);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  rot_mop := public.create_chore_rotation(h, 'Mop the floors', 'weekly', public.kl_today() - 7, array[mc, ma, mb], 2, null, 'floor', 'medium', null);
  perform public.create_chore_rotation(h, 'Deep clean the fridge', 'monthly', public.kl_today() + 10, array[ma, mb, mc], 1,
    'Throw out anything expired, wipe the shelves.', 'kitchen', 'low', 3);

  -- Garbage: Aiman did his turn; Chloe covered Ben's.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  select id into ch from public.chores where rotation_id = rot_bin and occurrence_seq = 0;
  perform public.set_chore_status(ch, 'done', null, ma);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  select id into ch from public.chores where rotation_id = rot_bin and occurrence_seq = 1;
  perform public.assign_chore(ch, mc);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.set_chore_status(ch, 'done', 'Ben was away in Penang', mc);
  -- Bathroom: Ben did his; Chloe's turn is overdue.
  perform set_config('request.jwt.claim.sub', ub::text, true);
  select id into ch from public.chores where rotation_id = rot_bath and occurrence_seq = 0;
  perform public.set_chore_status(ch, 'done', 'Also replaced the shower curtain', mb);
  -- Floors: Chloe did hers.
  perform set_config('request.jwt.claim.sub', uc::text, true);
  select id into ch from public.chores where rotation_id = rot_mop and occurrence_seq = 0;
  perform public.set_chore_status(ch, 'done', null, mc);

  perform set_config('request.jwt.claim.sub', uc::text, true);
  ch := public.create_chore(h, 'Buy a new mop head', public.kl_today() + 2, mb, 'The old one is falling apart', 'floor', 'high', null);
  perform public.add_comment(h, 'chore', ch, 'The microfibre ones at Mr DIY are good.');
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.add_comment(h, 'chore', ch, 'Noted, will grab one on Saturday.');
  perform public.create_chore(h, 'Descale the kettle', null, null, null, 'kitchen', 'low', null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  ch := public.create_chore(h, 'Return the parcel trolley to the guardhouse', public.kl_today() - 2, ma, null, 'other', 'medium', null);
  perform public.set_chore_status(ch, 'done', null, ma);

  -- House events.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  ev := public.create_event(h, 'Landlord inspection',
    ((public.kl_today() + 5) + time '10:00') at time zone 'Asia/Kuala_Lumpur', ((public.kl_today() + 5) + time '11:00') at time zone 'Asia/Kuala_Lumpur',
    false, 'landlord', 'Mr Lim is checking the aircon and the kitchen tap. Someone needs to be home.', null, 'none', 1, null, 1440);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  cm := public.add_comment(h, 'house_event', ev, 'I work from home that day, I can let him in.');
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.add_comment(h, 'house_event', ev, 'Thanks Ben!', cm);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.create_event(h, 'Friday makan',
    (friday + time '20:00') at time zone 'Asia/Kuala_Lumpur', (friday + time '22:00') at time zone 'Asia/Kuala_Lumpur',
    false, 'gathering', 'Take turns choosing where to eat.', 'Living room', 'weekly', 2, null, 180);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.create_event(h, 'Aircon servicing',
    (public.kl_today() + 12)::timestamp at time zone 'Asia/Kuala_Lumpur', ((public.kl_today() + 12) + time '23:59') at time zone 'Asia/Kuala_Lumpur',
    true, 'maintenance', 'All three units. Technician comes between 9am and 1pm.', null, 'none', 1, null, 1440);

  -- Notice board.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  nt := public.post_announcement(h, 'House rules', E'1. Quiet after 11pm on weeknights.\n2. Overnight guests: give everyone a heads-up here first.\n3. Label your food in the fridge; unlabelled = shared.\n4. Last one out locks the grille.', true, false);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.mark_announcements_read(h, array[nt]);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.mark_announcements_read(h, array[nt]);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  nt := public.post_announcement(h, 'Water cut this Saturday', 'Air Selangor maintenance from 9am to 5pm. Fill a few buckets on Friday night. They''re in the store room.', false, true);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.mark_announcements_read(h, array[nt]);
  perform public.add_comment(h, 'announcement', nt, 'Thanks! I''ll be out most of the day anyway.');
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.post_announcement(h, 'Parcel for Ben at the guardhouse', 'Shopee parcel arrived this afternoon. The guard needs your IC to release it.', false, false);

  -- Repairs.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  iss := public.report_issue(h, 'Kitchen tap dripping', 'Drips all night even when fully closed.', 'plumbing', 'Kitchen', 'high', 'household', mb);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.update_issue(iss, 'Kitchen tap dripping', 'Drips all night even when fully closed.', 'plumbing', 'Kitchen', 'high', 'household', mb,
    'Ah Seng Plumbing', '+60 12-888 1234', ((public.kl_today() + 3) + time '10:00') at time zone 'Asia/Kuala_Lumpur', 120.00);
  perform public.add_comment(h, 'maintenance', iss, 'He quoted RM120 including a new cartridge. Booked for 10am.');
  perform set_config('request.jwt.claim.sub', uc::text, true);
  iss := public.report_issue(h, 'Aircon in Chloe’s room not cooling', 'Blows air but it’s warm.', 'aircon', 'Chloe’s room', 'medium', 'landlord', mc);
  perform public.set_issue_status(iss, 'waiting', 'Landlord says his technician can come next week', null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  iss := public.report_issue(h, 'Bathroom door handle broken', 'Came off in my hand.', 'structure', 'Common bathroom', 'medium', 'household', ma);
  perform public.set_issue_status(iss, 'resolved', 'Bought and fitted a new handle from Mr DIY', 45.00);
  select id into cat_equip from public.expense_categories where household_id = h and name = 'Repairs';
  perform public.record_maintenance_expense(iss, cat_equip, ma, 45.00, public.kl_today() - 5, 'equal', array[ma, mb, mc], null, 'demo-door-handle');

  -- Remarks.
  perform set_config('request.jwt.claim.sub', uc::text, true);
  rk := public.create_remark(h, 'complaint', 'Dishes left in the sink overnight', 'Most mornings the sink is full and I can''t make breakfast.');
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.add_comment(h, 'remark', rk, 'Guilty, sorry. Late shifts this week. Will soak and wash before bed.');
  perform public.set_remark_status(rk, 'discussing', null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.add_comment(h, 'remark', rk, 'Maybe a rule: dishes done the same night? We could add it to the house rules.');
  perform set_config('request.jwt.claim.sub', ub::text, true);
  rk := public.create_remark(h, 'suggestion', 'Get a shoe rack for the entrance', 'Shoes everywhere at the door.');
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.set_remark_status(rk, 'resolved', 'Aiman buys one from IKEA this weekend and adds it as a shared expense.');
  rk := public.create_remark(h, 'suggestion', 'Clean the aircon filters every month', 'They were filthy last time and the units smell.');
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.convert_remark_to_chore(rk, 'Clean the aircon filters', mc, public.kl_today() + 6, 'living_room', 'medium');
  perform set_config('request.jwt.claim.sub', ub::text, true);
  rk := public.create_remark(h, 'complaint', 'Shower drain is really slow', 'Water pools for ages after a shower.');
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.convert_remark_to_issue(rk, 'Blocked shower drain', 'plumbing', 'Common bathroom', 'high', 'undecided');

  -- Inventory.
  perform set_config('request.jwt.claim.sub', ua::text, true);
  select id into e from public.shared_expenses where household_id = h and description = 'New rice cooker';
  perform public.add_inventory_item(h, 'Rice cooker', 'kitchen', 'shared', null, 1, 'new', 'Kitchen', public.kl_today() - 10, 189.00, 'Harvey Norman',
    (public.kl_today() - 10 + interval '1 year')::date, 'Panasonic SR-CL188', 'Manual is in the kitchen drawer.', e);
  perform public.add_inventory_item(h, 'Water dispenser', 'kitchen', 'landlord', null, 1, 'good', 'Kitchen', null, null, null, null, null, null, null);
  perform public.add_inventory_item(h, 'Sofa (3-seater)', 'furniture', 'landlord', null, 1, 'fair', 'Living room', null, null, null, null, null, 'Small tear on the left armrest when we moved in. Photo in the landlord''s inventory list.', null);
  item := public.add_inventory_item(h, 'Washing machine', 'appliance', 'landlord', null, 1, 'fair', 'Yard', null, null, null, null, 'LG 8kg front loader', null, null);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.add_inventory_item(h, 'Vacuum cleaner', 'cleaning', 'shared', null, 1, 'good', 'Store room', public.kl_today() - 345, 399.00, 'Lazada',
    public.kl_today() + 20, 'Dyson V8', null, null);
  perform public.add_inventory_item(h, 'Air fryer', 'appliance', 'personal', mb, 1, 'good', 'Kitchen', public.kl_today() - 120, 259.00, 'Shopee', null, null, 'Ben''s, but feel free to use it. Just clean it after.', null);
  perform public.report_item_issue(item, 'Washing machine leaks during spin', 'appliance', 'A puddle forms under the door on every spin cycle.', 'medium', 'landlord');

  perform set_config('request.jwt.claim.sub', '', true);
  raise notice 'Demo house created: %', h;
end $$;
