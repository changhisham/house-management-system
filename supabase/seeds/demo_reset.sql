-- =====================================================================
-- HomeBase · Remove DEMO data only.
-- Deletes every property tagged system_settings.demo_data = true and all
-- rows that belong to it. Ledger tables are immutable by trigger, so this
-- script must run as a superuser with triggers disabled for the session.
-- Production properties are never touched.
-- =====================================================================
begin;
set local session_replication_role = replica;  -- bypass immutability triggers for demo cleanup only

create temp table _demo_props on commit drop as
  select property_id as id from public.system_settings where key = 'demo_data' and value = 'true'::jsonb and property_id is not null;

delete from public.payment_allocations where payment_id in (select id from public.payments where property_id in (select id from _demo_props));
delete from public.credit_balances where property_id in (select id from _demo_props);
delete from public.payments where property_id in (select id from _demo_props);
delete from public.financial_adjustments where property_id in (select id from _demo_props);
delete from public.bill_allocation_lines where allocation_id in (
  select a.id from public.bill_allocations a join public.bills b on b.id = a.bill_id where b.property_id in (select id from _demo_props));
delete from public.bill_allocations where bill_id in (select id from public.bills where property_id in (select id from _demo_props));
delete from public.bills where property_id in (select id from _demo_props);
delete from public.recurring_bill_rules where property_id in (select id from _demo_props);
delete from public.allocation_templates where property_id in (select id from _demo_props);
delete from public.asset_maintenance where asset_id in (select id from public.assets where property_id in (select id from _demo_props));
delete from public.expenses where property_id in (select id from _demo_props);
delete from public.maintenance_updates where request_id in (select id from public.maintenance_requests where property_id in (select id from _demo_props));
delete from public.maintenance_requests where property_id in (select id from _demo_props);
delete from public.assets where property_id in (select id from _demo_props);
delete from public.contractors where property_id in (select id from _demo_props);
delete from public.tasks where property_id in (select id from _demo_props);
delete from public.event_reminders where event_id in (select id from public.house_events where property_id in (select id from _demo_props));
delete from public.house_events where property_id in (select id from _demo_props);
delete from public.documents where property_id in (select id from _demo_props);
delete from public.notifications where property_id in (select id from _demo_props);
delete from public.occupant_contribution_rules where occupancy_id in (select id from public.occupancies where property_id in (select id from _demo_props));
delete from public.occupancies where property_id in (select id from _demo_props);
delete from public.occupants where property_id in (select id from _demo_props);
delete from public.rooms where property_id in (select id from _demo_props);
delete from public.role_assignments where property_id in (select id from _demo_props);
delete from public.audit_logs where property_id in (select id from _demo_props);
delete from public.system_settings where property_id in (select id from _demo_props);
delete from public.properties where id in (select id from _demo_props);
commit;
