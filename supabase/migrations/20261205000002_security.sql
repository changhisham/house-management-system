-- =====================================================================
-- HomeBase · 0002 · Roles, permissions, authorization helpers, RLS
-- =====================================================================

-- ---------------------------------------------------------------------
-- Reference data: roles & permissions (production data, not demo)
-- ---------------------------------------------------------------------
insert into public.roles (key, name, description, rank) values
  ('owner',             'Owner',             'Full control including administrator management and system settings.', 100),
  ('administrator',     'Administrator',     'Manages day-to-day operations across all modules except administrators.', 80),
  ('finance_admin',     'Finance Admin',     'Manages bills, allocations, payments, expenses and financial reports.', 60),
  ('maintenance_admin', 'Maintenance Admin', 'Manages maintenance, inventory, tasks and the calendar.', 40),
  ('viewer',            'Viewer',            'Read-only access to operational and financial data.', 10);

insert into public.permissions (key, module, description) values
  ('dashboard.view',       'dashboard',   'View dashboard'),
  ('properties.view',      'properties',  'View properties and rooms'),
  ('properties.manage',    'properties',  'Create and edit properties and rooms'),
  ('occupants.view',       'occupants',   'View occupants and occupancy history'),
  ('occupants.manage',     'occupants',   'Create/edit occupants, move-in and move-out'),
  ('bills.view',           'bills',       'View bills and allocations'),
  ('bills.manage',         'bills',       'Create/edit bills, recurring rules and draft allocations'),
  ('allocations.finalize', 'bills',       'Finalize bill allocations and post adjustments'),
  ('payments.view',        'payments',    'View payments, balances and credits'),
  ('payments.manage',      'payments',    'Record payments, apply credits and refunds'),
  ('payments.reverse',     'payments',    'Reverse finalized payments'),
  ('expenses.view',        'expenses',    'View expenses'),
  ('expenses.manage',      'expenses',    'Create/edit/void expenses'),
  ('calendar.view',        'calendar',    'View calendar'),
  ('calendar.manage',      'calendar',    'Manage events and reminders'),
  ('tasks.view',           'tasks',       'View tasks and chores'),
  ('tasks.manage',         'tasks',       'Manage tasks and chores'),
  ('maintenance.view',     'maintenance', 'View maintenance requests and contractors'),
  ('maintenance.manage',   'maintenance', 'Manage maintenance requests and contractors'),
  ('inventory.view',       'inventory',   'View inventory'),
  ('inventory.manage',     'inventory',   'Manage inventory and service history'),
  ('documents.view',       'documents',   'View and download documents'),
  ('documents.manage',     'documents',   'Upload, edit and remove documents'),
  ('reports.view',         'reports',     'View reports'),
  ('reports.export',       'reports',     'Export reports (PDF/Excel/CSV)'),
  ('audit.view',           'audit',       'View activity logs'),
  ('admins.manage',        'admins',      'Invite administrators and manage roles'),
  ('settings.manage',      'settings',    'Manage system settings, categories and templates');

-- Owner: everything
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p where r.key = 'owner';

-- Administrator: everything except administrator management
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p
where r.key = 'administrator' and p.key <> 'admins.manage';

-- Finance admin
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key in (
  'dashboard.view','properties.view','occupants.view','bills.view','bills.manage','allocations.finalize',
  'payments.view','payments.manage','payments.reverse','expenses.view','expenses.manage',
  'calendar.view','tasks.view','maintenance.view','inventory.view','documents.view','documents.manage',
  'reports.view','reports.export','audit.view')
where r.key = 'finance_admin';

-- Maintenance admin
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key in (
  'dashboard.view','properties.view','occupants.view','calendar.view','calendar.manage',
  'tasks.view','tasks.manage','maintenance.view','maintenance.manage','inventory.view','inventory.manage',
  'documents.view','documents.manage','expenses.view')
where r.key = 'maintenance_admin';

-- Viewer
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key in (
  'dashboard.view','properties.view','occupants.view','bills.view','payments.view','expenses.view',
  'calendar.view','tasks.view','maintenance.view','inventory.view','documents.view','reports.view')
where r.key = 'viewer';

-- ---------------------------------------------------------------------
-- Authorization helpers. SECURITY DEFINER so they can read the
-- permission tables regardless of the caller's RLS visibility.
-- ---------------------------------------------------------------------
create or replace function public.is_active_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles pr
    join public.role_assignments ra on ra.profile_id = pr.id
    where pr.id = auth.uid() and pr.status = 'active'
  );
$$;

-- p_property NULL: permission granted for at least one property (or globally)
create or replace function public.has_permission(p_permission text, p_property uuid default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles pr
    join public.role_assignments ra on ra.profile_id = pr.id
    join public.role_permissions rp on rp.role_id = ra.role_id
    join public.permissions p on p.id = rp.permission_id
    where pr.id = auth.uid()
      and pr.status = 'active'
      and p.key = p_permission
      and (ra.property_id is null or p_property is null or ra.property_id = p_property)
  );
$$;

-- Global permission: must be granted by an assignment that covers all properties
create or replace function public.has_global_permission(p_permission text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles pr
    join public.role_assignments ra on ra.profile_id = pr.id and ra.property_id is null
    join public.role_permissions rp on rp.role_id = ra.role_id
    join public.permissions p on p.id = rp.permission_id
    where pr.id = auth.uid() and pr.status = 'active' and p.key = p_permission
  );
$$;

-- Raises a safe, non-leaky error when the caller lacks a permission.
create or replace function public.require_permission(p_permission text, p_property uuid default null)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if not public.has_permission(p_permission, p_property) then
    raise exception 'You do not have permission to perform this action (%).', p_permission
      using errcode = '42501';
  end if;
end;
$$;

-- Permissions of the current user, for UI gating (server still enforces).
create or replace function public.my_permissions()
returns table (permission text, property_id uuid)
language sql stable security definer set search_path = ''
as $$
  select distinct p.key, ra.property_id
  from public.profiles pr
  join public.role_assignments ra on ra.profile_id = pr.id
  join public.role_permissions rp on rp.role_id = ra.role_id
  join public.permissions p on p.id = rp.permission_id
  where pr.id = auth.uid() and pr.status = 'active';
$$;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','roles','permissions','role_permissions','role_assignments','properties','rooms',
    'occupants','occupancies','occupant_contribution_rules','bill_categories','allocation_templates',
    'recurring_bill_rules','bills','bill_allocations','bill_allocation_lines','payment_methods',
    'financial_adjustments','payments','payment_allocations','credit_balances','expense_categories',
    'contractors','assets','maintenance_requests','maintenance_updates','expenses','asset_maintenance',
    'house_events','event_reminders','tasks','documents','notifications','notification_preferences',
    'audit_logs','system_settings']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Standard property-scoped CRUD policies: <module>.view / <module>.manage
do $$
declare
  r record;
begin
  for r in select * from (values
    ('rooms','properties'), ('occupants','occupants'), ('occupancies','occupants'),
    ('allocation_templates','bills'), ('recurring_bill_rules','bills'), ('bills','bills'),
    ('contractors','maintenance'), ('maintenance_requests','maintenance'),
    ('assets','inventory'), ('expenses','expenses'),
    ('house_events','calendar'), ('tasks','tasks'), ('documents','documents')
  ) as v(tbl, module)
  loop
    execute format($f$create policy %1$s_select on public.%1$I for select to authenticated
      using (public.has_permission('%2$s.view', property_id))$f$, r.tbl, r.module);
    execute format($f$create policy %1$s_insert on public.%1$I for insert to authenticated
      with check (public.has_permission('%2$s.manage', property_id))$f$, r.tbl, r.module);
    execute format($f$create policy %1$s_update on public.%1$I for update to authenticated
      using (public.has_permission('%2$s.manage', property_id))
      with check (public.has_permission('%2$s.manage', property_id))$f$, r.tbl, r.module);
    execute format($f$create policy %1$s_delete on public.%1$I for delete to authenticated
      using (public.has_permission('%2$s.manage', property_id))$f$, r.tbl, r.module);
  end loop;
end $$;

-- Properties
create policy properties_select on public.properties for select to authenticated
  using (public.has_permission('properties.view', id));
create policy properties_insert on public.properties for insert to authenticated
  with check (public.has_global_permission('settings.manage'));
create policy properties_update on public.properties for update to authenticated
  using (public.has_permission('properties.manage', id))
  with check (public.has_permission('properties.manage', id));
-- no delete policy: properties are archived (is_active=false), never deleted from the UI

-- Profiles / roles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_active_admin());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid() or public.has_global_permission('admins.manage'))
  with check (id = auth.uid() or public.has_global_permission('admins.manage'));

create policy roles_select on public.roles for select to authenticated using (public.is_active_admin());
create policy permissions_select on public.permissions for select to authenticated using (public.is_active_admin());
create policy role_permissions_select on public.role_permissions for select to authenticated using (public.is_active_admin());
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check (public.has_global_permission('admins.manage'));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using (public.has_global_permission('admins.manage'));

create policy role_assignments_select on public.role_assignments for select to authenticated
  using (profile_id = auth.uid() or public.is_active_admin());
create policy role_assignments_insert on public.role_assignments for insert to authenticated
  with check (public.has_global_permission('admins.manage'));
create policy role_assignments_delete on public.role_assignments for delete to authenticated
  using (public.has_global_permission('admins.manage'));

-- Contribution rules (scoped through occupancy)
create policy contribution_rules_select on public.occupant_contribution_rules for select to authenticated
  using (exists (select 1 from public.occupancies o where o.id = occupancy_id
                 and public.has_permission('occupants.view', o.property_id)));
create policy contribution_rules_write on public.occupant_contribution_rules for all to authenticated
  using (exists (select 1 from public.occupancies o where o.id = occupancy_id
                 and public.has_permission('occupants.manage', o.property_id)))
  with check (exists (select 1 from public.occupancies o where o.id = occupancy_id
                 and public.has_permission('occupants.manage', o.property_id)));

-- Categories & payment methods (global or per-property)
create policy bill_categories_select on public.bill_categories for select to authenticated
  using (public.is_active_admin() and (property_id is null or public.has_permission('bills.view', property_id)));
create policy bill_categories_write on public.bill_categories for all to authenticated
  using (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end)
  with check (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end);

create policy expense_categories_select on public.expense_categories for select to authenticated
  using (public.is_active_admin() and (property_id is null or public.has_permission('expenses.view', property_id)));
create policy expense_categories_write on public.expense_categories for all to authenticated
  using (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end)
  with check (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end);

create policy payment_methods_select on public.payment_methods for select to authenticated
  using (public.is_active_admin());
create policy payment_methods_write on public.payment_methods for all to authenticated
  using (public.has_global_permission('settings.manage'))
  with check (public.has_global_permission('settings.manage'));

-- Finance ledger: READ-ONLY through RLS. All writes go through the
-- SECURITY DEFINER functions in 0004, which validate and lock.
create policy bill_allocations_select on public.bill_allocations for select to authenticated
  using (exists (select 1 from public.bills b where b.id = bill_id and public.has_permission('bills.view', b.property_id)));
create policy bill_allocation_lines_select on public.bill_allocation_lines for select to authenticated
  using (exists (select 1 from public.bill_allocations a join public.bills b on b.id = a.bill_id
                 where a.id = allocation_id and public.has_permission('bills.view', b.property_id)));
create policy financial_adjustments_select on public.financial_adjustments for select to authenticated
  using (public.has_permission('payments.view', property_id) or public.has_permission('bills.view', property_id));
create policy payments_select on public.payments for select to authenticated
  using (public.has_permission('payments.view', property_id));
create policy payment_allocations_select on public.payment_allocations for select to authenticated
  using (exists (select 1 from public.payments p where p.id = payment_id and public.has_permission('payments.view', p.property_id)));
create policy credit_balances_select on public.credit_balances for select to authenticated
  using (public.has_permission('payments.view', property_id));

-- Child tables
create policy maintenance_updates_select on public.maintenance_updates for select to authenticated
  using (exists (select 1 from public.maintenance_requests m where m.id = request_id and public.has_permission('maintenance.view', m.property_id)));
create policy maintenance_updates_insert on public.maintenance_updates for insert to authenticated
  with check (exists (select 1 from public.maintenance_requests m where m.id = request_id and public.has_permission('maintenance.manage', m.property_id)));

create policy event_reminders_select on public.event_reminders for select to authenticated
  using (exists (select 1 from public.house_events e where e.id = event_id and public.has_permission('calendar.view', e.property_id)));
create policy event_reminders_write on public.event_reminders for all to authenticated
  using (exists (select 1 from public.house_events e where e.id = event_id and public.has_permission('calendar.manage', e.property_id)))
  with check (exists (select 1 from public.house_events e where e.id = event_id and public.has_permission('calendar.manage', e.property_id)));

create policy asset_maintenance_select on public.asset_maintenance for select to authenticated
  using (exists (select 1 from public.assets a where a.id = asset_id and public.has_permission('inventory.view', a.property_id)));
create policy asset_maintenance_write on public.asset_maintenance for all to authenticated
  using (exists (select 1 from public.assets a where a.id = asset_id and public.has_permission('inventory.manage', a.property_id)))
  with check (exists (select 1 from public.assets a where a.id = asset_id and public.has_permission('inventory.manage', a.property_id)));

-- Notifications: own only
create policy notifications_select on public.notifications for select to authenticated using (profile_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy notifications_delete on public.notifications for delete to authenticated using (profile_id = auth.uid());
create policy notification_prefs_all on public.notification_preferences for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- Audit: read-only, inserted only by SECURITY DEFINER triggers
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (public.has_permission('audit.view', property_id) or (property_id is null and public.has_global_permission('audit.view')));

-- Settings
create policy system_settings_select on public.system_settings for select to authenticated
  using (public.is_active_admin() and (property_id is null or public.has_permission('properties.view', property_id)));
create policy system_settings_write on public.system_settings for all to authenticated
  using (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end)
  with check (case when property_id is null then public.has_global_permission('settings.manage')
              else public.has_permission('settings.manage', property_id) end);

-- ---------------------------------------------------------------------
-- Grants: anon gets nothing. authenticated is constrained by RLS.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
-- Ledger tables are additionally protected from direct DML at the grant level
revoke insert, update, delete on public.payments, public.payment_allocations, public.credit_balances,
  public.financial_adjustments, public.bill_allocations, public.bill_allocation_lines, public.audit_logs
  from authenticated;
