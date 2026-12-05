-- =====================================================================
-- HomeBase · DEMO DATA (development only — never run in production)
--
-- Builds a demo house for three existing users:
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
  this_month date := date_trunc('month', current_date)::date;
  last_month date := (date_trunc('month', current_date) - interval '1 month')::date;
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
  perform public.record_transfer(h, mb, ma, 800.00, current_date, 'duitnow', 'Rent', null, null, null);
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.record_transfer(h, mc, ma, 375.00, current_date, 'tng', 'Half rent, rest on payday', null, null, null);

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
  perform public.create_bill(h, cat_iwk, 'IWK quarterly', 24.00, 'equal', array[ma, mb, mc], null, 'Indah Water', current_date + 2, null, null, null, null, null, null, null, null);

  -- Shared expenses.
  perform set_config('request.jwt.claim.sub', uc::text, true);
  perform public.record_expense(h, cat_groc, 'Weekly groceries', 123.45, current_date - 6, mc, 'equal', array[ma, mb, mc], null, 'Jaya Grocer', null, null);
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_expense(h, cat_clean, 'Floor cleaner, sponges, bin bags', 58.90, current_date - 4, mb, 'equal', array[ma, mb, mc], null, 'Mr DIY', null, null);
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform public.record_expense(h, cat_water2, 'Water dispenser refill x4', 32.00, current_date - 3, ma, 'custom', array[ma, mb, mc], array[8.00, 8.00, 16.00], null, 'Chloe takes two bottles to work', null);
  perform public.record_expense(h, cat_equip, 'New rice cooker', 189.00, current_date - 10, ma, 'equal', array[ma, mb, mc], null, 'Harvey Norman', null, null);

  -- A partial repayment for the TNB bill.
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform public.record_transfer(h, mb, ma, 40.00, current_date - 1, 'duitnow', null, 'For TNB', null, null);

  perform set_config('request.jwt.claim.sub', '', true);
  raise notice 'Demo house created: %', h;
end $$;
