-- =====================================================================
-- HomeBase · Phase 4: notice board, remarks, maintenance
--
-- Notices: announcements with pins, an "important" flag and per-person
-- read receipts. Remarks: feedback / complaints / suggestions with a
-- discussion and a tracked resolution; a remark can become a chore or a
-- maintenance issue (once). Maintenance: repair requests with who's
-- responsible (landlord or the house), a coordinator, contractor,
-- schedule and costs. A house-paid repair can be recorded as a shared
-- expense atomically.
-- =====================================================================

-- ---------- tables ------------------------------------------------------

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  author_member_id uuid references public.household_members (id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null check (char_length(trim(body)) between 1 and 5000),
  is_important boolean not null default false,
  pinned_at timestamptz,
  pinned_by_member_id uuid references public.household_members (id) on delete set null,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index announcements_household on public.announcements (household_id, created_at desc);
create trigger announcements_updated before update on public.announcements for each row execute function public.set_updated_at();

create table public.announcement_reads (
  announcement_id uuid not null references public.announcements (id) on delete cascade,
  member_id uuid not null references public.household_members (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, member_id)
);

create table public.maintenance_issues (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 160),
  description text check (description is null or char_length(description) <= 3000),
  category text not null default 'other' check (category in ('plumbing', 'electrical', 'aircon', 'appliance', 'furniture', 'structure', 'pest', 'internet', 'other')),
  location text check (location is null or char_length(location) <= 80),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'waiting', 'scheduled', 'in_progress', 'resolved', 'cancelled')),
  responsibility text not null default 'undecided' check (responsibility in ('landlord', 'household', 'undecided')),
  assigned_member_id uuid references public.household_members (id) on delete set null,
  contractor_name text check (contractor_name is null or char_length(contractor_name) <= 120),
  contractor_phone text check (contractor_phone is null or contractor_phone ~ '^[+0-9][0-9 -]{6,19}$'),
  scheduled_for timestamptz,
  estimated_cost numeric(12, 2) check (estimated_cost is null or estimated_cost >= 0),
  actual_cost numeric(12, 2) check (actual_cost is null or actual_cost >= 0),
  expense_id uuid references public.shared_expenses (id) on delete set null,
  status_note text check (status_note is null or char_length(status_note) <= 500),
  resolved_at timestamptz,
  reported_by_member_id uuid references public.household_members (id) on delete set null,
  source_remark_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint maintenance_resolved check ((status = 'resolved') = (resolved_at is not null))
);
create index maintenance_household on public.maintenance_issues (household_id, status);
create trigger maintenance_updated before update on public.maintenance_issues for each row execute function public.set_updated_at();

create table public.remarks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  author_member_id uuid references public.household_members (id) on delete set null,
  kind text not null default 'feedback' check (kind in ('feedback', 'complaint', 'suggestion', 'question')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text check (body is null or char_length(body) <= 3000),
  status text not null default 'open' check (status in ('open', 'discussing', 'resolved', 'dismissed')),
  resolution text check (resolution is null or char_length(resolution) <= 1000),
  resolved_at timestamptz,
  resolved_by_member_id uuid references public.household_members (id) on delete set null,
  converted_to_type text check (converted_to_type is null or converted_to_type in ('chore', 'maintenance')),
  converted_to_id uuid,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint remarks_resolved check ((status in ('resolved', 'dismissed')) = (resolved_at is not null)),
  constraint remarks_converted check ((converted_to_type is null) = (converted_to_id is null))
);
create index remarks_household on public.remarks (household_id, status, created_at desc);
create trigger remarks_updated before update on public.remarks for each row execute function public.set_updated_at();

alter table public.maintenance_issues
  add constraint maintenance_source_remark foreign key (source_remark_id) references public.remarks (id) on delete set null;

-- Comments can now be left on notices, remarks and repairs too.
alter table public.comments drop constraint comments_target_type_check;
alter table public.comments add constraint comments_target_type_check
  check (target_type in ('chore', 'house_event', 'announcement', 'remark', 'maintenance'));

-- ---------- RLS: members read; writes through RPCs ------------------------

do $$
declare t text;
begin
  foreach t in array array['announcements', 'announcement_reads', 'maintenance_issues', 'remarks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_household_member(household_id))', t || '_select', t);
  end loop;
  -- Read receipts are not interesting history; everything else is audited.
  foreach t in array array['announcements', 'maintenance_issues', 'remarks'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_activity()', t || '_audit', t);
  end loop;
end $$;

-- ---------- notices -----------------------------------------------------

create or replace function public.post_announcement(p_household uuid, p_title text, p_body text, p_pinned boolean default false, p_important boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_id uuid;
begin
  v_me := require_member(p_household);
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Give the notice a title.'); end if;
  if p_body is null or char_length(trim(p_body)) = 0 then perform fail('Write the notice first.'); end if;
  if char_length(p_body) > 5000 then perform fail('Keep notices under 5000 characters.'); end if;
  insert into announcements (household_id, author_member_id, title, body, is_important, pinned_at, pinned_by_member_id)
  values (p_household, v_me, trim(p_title), trim(p_body), coalesce(p_important, false),
          case when p_pinned then now() end, case when p_pinned then v_me end)
  returning id into v_id;
  insert into announcement_reads (announcement_id, member_id, household_id) values (v_id, v_me, p_household);
  return v_id;
end $$;

create or replace function public.update_announcement(p_announcement uuid, p_title text, p_body text, p_important boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare a announcements%rowtype; v_me uuid;
begin
  select * into a from announcements where id = p_announcement for update;
  if not found then perform fail('Notice not found.', 'P0002'); end if;
  v_me := require_member(a.household_id);
  if a.author_member_id is distinct from v_me then perform fail('Only the person who posted it can edit it.', '42501'); end if;
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Give the notice a title.'); end if;
  if p_body is null or char_length(trim(p_body)) = 0 then perform fail('Write the notice first.'); end if;
  if char_length(p_body) > 5000 then perform fail('Keep notices under 5000 characters.'); end if;
  update announcements set title = trim(p_title), body = trim(p_body), is_important = coalesce(p_important, false), edited_at = now()
   where id = p_announcement;
end $$;

create or replace function public.set_announcement_pinned(p_announcement uuid, p_pinned boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a announcements%rowtype; v_me uuid;
begin
  select * into a from announcements where id = p_announcement for update;
  if not found then perform fail('Notice not found.', 'P0002'); end if;
  v_me := require_member(a.household_id);
  if a.author_member_id is distinct from v_me and not is_household_owner(a.household_id) then
    perform fail('Only the person who posted it, or the owner, can pin or unpin it.', '42501');
  end if;
  update announcements set pinned_at = case when p_pinned then coalesce(pinned_at, now()) end,
                           pinned_by_member_id = case when p_pinned then coalesce(pinned_by_member_id, v_me) end
   where id = p_announcement;
end $$;

create or replace function public.delete_announcement(p_announcement uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a announcements%rowtype; v_me uuid;
begin
  select * into a from announcements where id = p_announcement for update;
  if not found then perform fail('Notice not found.', 'P0002'); end if;
  v_me := require_member(a.household_id);
  if a.author_member_id is distinct from v_me and not is_household_owner(a.household_id) then
    perform fail('Only the person who posted it, or the owner, can delete it.', '42501');
  end if;
  delete from comments where target_type = 'announcement' and target_id = p_announcement;
  update documents set deleted_at = now() where entity_type = 'announcement' and entity_id = p_announcement and deleted_at is null;
  delete from announcements where id = p_announcement;
end $$;

create or replace function public.mark_announcements_read(p_household uuid, p_announcements uuid[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_n int;
begin
  v_me := require_member(p_household);
  insert into announcement_reads (announcement_id, member_id, household_id)
  select a.id, v_me, p_household from announcements a
   where a.household_id = p_household and (p_announcements is null or a.id = any (p_announcements))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------- maintenance -------------------------------------------------

create or replace function public.validate_issue(p_title text, p_category text, p_priority text, p_responsibility text, p_location text, p_phone text, p_estimate numeric)
returns void language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Say what needs fixing.'); end if;
  if p_category not in ('plumbing', 'electrical', 'aircon', 'appliance', 'furniture', 'structure', 'pest', 'internet', 'other') then perform fail('Unknown repair type.'); end if;
  if p_priority not in ('low', 'medium', 'high', 'urgent') then perform fail('Unknown priority.'); end if;
  if p_responsibility not in ('landlord', 'household', 'undecided') then perform fail('Choose who is responsible.'); end if;
  if p_location is not null and char_length(p_location) > 80 then perform fail('Keep the location short.'); end if;
  if p_phone is not null and p_phone !~ '^[+0-9][0-9 -]{6,19}$' then perform fail('Enter a valid phone number for the contractor.'); end if;
  if p_estimate is not null and (p_estimate < 0 or p_estimate <> round(p_estimate, 2)) then perform fail('Enter a valid estimated cost.'); end if;
end $$;

create or replace function public.report_issue(
  p_household uuid, p_title text, p_description text default null, p_category text default 'other',
  p_location text default null, p_priority text default 'medium', p_responsibility text default 'undecided',
  p_assigned_member uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_id uuid;
begin
  v_me := require_member(p_household);
  perform validate_issue(p_title, p_category, p_priority, p_responsibility, nullif(trim(p_location), ''), null, null);
  if p_assigned_member is not null then perform assert_active_member(p_household, p_assigned_member, 'The person following it up'); end if;
  insert into maintenance_issues (household_id, title, description, category, location, priority, responsibility, assigned_member_id, reported_by_member_id)
  values (p_household, trim(p_title), nullif(trim(p_description), ''), p_category, nullif(trim(p_location), ''), p_priority, p_responsibility,
          p_assigned_member, v_me)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_issue(
  p_issue uuid, p_title text, p_description text default null, p_category text default 'other',
  p_location text default null, p_priority text default 'medium', p_responsibility text default 'undecided',
  p_assigned_member uuid default null, p_contractor_name text default null, p_contractor_phone text default null,
  p_scheduled_for timestamptz default null, p_estimated_cost numeric default null
) returns void language plpgsql security definer set search_path = public as $$
declare i maintenance_issues%rowtype;
begin
  select * into i from maintenance_issues where id = p_issue for update;
  if not found then perform fail('Repair not found.', 'P0002'); end if;
  perform require_member(i.household_id);
  perform validate_issue(p_title, p_category, p_priority, p_responsibility, nullif(trim(p_location), ''), nullif(trim(p_contractor_phone), ''), p_estimated_cost);
  if p_assigned_member is not null then perform assert_active_member(i.household_id, p_assigned_member, 'The person following it up'); end if;
  if i.expense_id is not null and p_responsibility <> 'household' then
    perform fail('This repair’s cost is already shared as a house expense. Void that expense first.');
  end if;
  update maintenance_issues set title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category,
    location = nullif(trim(p_location), ''), priority = p_priority, responsibility = p_responsibility, assigned_member_id = p_assigned_member,
    contractor_name = nullif(trim(p_contractor_name), ''), contractor_phone = nullif(trim(p_contractor_phone), ''),
    scheduled_for = p_scheduled_for, estimated_cost = p_estimated_cost,
    -- Setting a visit date on an open or waiting issue moves it to scheduled.
    status = case when p_scheduled_for is not null and i.status in ('open', 'waiting') then 'scheduled' else status end
  where id = p_issue;
end $$;

create or replace function public.set_issue_status(p_issue uuid, p_status text, p_note text default null, p_actual_cost numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare i maintenance_issues%rowtype;
begin
  select * into i from maintenance_issues where id = p_issue for update;
  if not found then perform fail('Repair not found.', 'P0002'); end if;
  perform require_member(i.household_id);
  if p_status not in ('open', 'waiting', 'scheduled', 'in_progress', 'resolved', 'cancelled') then perform fail('Unknown status.'); end if;
  if p_note is not null and char_length(p_note) > 500 then perform fail('Keep the note under 500 characters.'); end if;
  if p_actual_cost is not null and (p_actual_cost < 0 or p_actual_cost <> round(p_actual_cost, 2)) then perform fail('Enter a valid cost.'); end if;
  if i.expense_id is not null and p_actual_cost is not null and p_actual_cost is distinct from i.actual_cost then
    perform fail('The cost is already shared as a house expense. Void that expense to change it.');
  end if;
  if p_status = i.status and p_actual_cost is null and p_note is null then return; end if;
  update maintenance_issues set status = p_status,
    status_note = coalesce(nullif(trim(p_note), ''), case when p_status = i.status then status_note end),
    actual_cost = coalesce(p_actual_cost, actual_cost),
    resolved_at = case when p_status = 'resolved' then coalesce(resolved_at, now()) end
  where id = p_issue;
end $$;

-- Share a house-paid repair as an expense, in one transaction. Idempotent per key.
create or replace function public.record_maintenance_expense(
  p_issue uuid, p_category uuid, p_paid_by uuid, p_amount numeric, p_spent_on date,
  p_split_method text, p_members uuid[], p_values numeric[] default null, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare i maintenance_issues%rowtype; v_expense uuid; v_status text; v_key text;
begin
  select * into i from maintenance_issues where id = p_issue for update;
  if not found then perform fail('Repair not found.', 'P0002'); end if;
  perform require_member(i.household_id);
  if i.expense_id is not null then
    select status, idempotency_key into v_status, v_key from shared_expenses where id = i.expense_id;
    if p_idempotency_key is not null and v_key = p_idempotency_key then return i.expense_id; end if;
    if v_status = 'recorded' then perform fail('This repair is already shared as a house expense.'); end if;
  end if;
  if i.responsibility = 'landlord' then perform fail('The landlord is paying for this one, so there is nothing to share.'); end if;
  v_expense := record_expense(i.household_id, p_category, 'Repair: ' || i.title, p_amount, p_spent_on, p_paid_by,
                              p_split_method, p_members, p_values, i.contractor_name, null, p_idempotency_key);
  update maintenance_issues set expense_id = v_expense, actual_cost = p_amount, responsibility = 'household' where id = p_issue;
  return v_expense;
end $$;

create or replace function public.delete_issue(p_issue uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i maintenance_issues%rowtype; v_me uuid;
begin
  select * into i from maintenance_issues where id = p_issue for update;
  if not found then perform fail('Repair not found.', 'P0002'); end if;
  v_me := require_member(i.household_id);
  if i.reported_by_member_id is distinct from v_me and not is_household_owner(i.household_id) then
    perform fail('Only the person who reported it, or the owner, can delete it.', '42501');
  end if;
  if i.expense_id is not null and exists (select 1 from shared_expenses where id = i.expense_id and status = 'recorded') then
    perform fail('Its cost is shared as a house expense. Void that expense first, or cancel the repair instead.');
  end if;
  delete from comments where target_type = 'maintenance' and target_id = p_issue;
  update documents set deleted_at = now() where entity_type = 'maintenance' and entity_id = p_issue and deleted_at is null;
  update remarks set converted_to_type = null, converted_to_id = null where converted_to_type = 'maintenance' and converted_to_id = p_issue;
  delete from maintenance_issues where id = p_issue;
end $$;

-- ---------- remarks -----------------------------------------------------

create or replace function public.create_remark(p_household uuid, p_kind text, p_title text, p_body text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_id uuid;
begin
  v_me := require_member(p_household);
  if p_kind not in ('feedback', 'complaint', 'suggestion', 'question') then perform fail('Choose feedback, complaint, suggestion or question.'); end if;
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Sum it up in a few words.'); end if;
  if p_body is not null and char_length(p_body) > 3000 then perform fail('Keep it under 3000 characters.'); end if;
  insert into remarks (household_id, author_member_id, kind, title, body)
  values (p_household, v_me, p_kind, trim(p_title), nullif(trim(p_body), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_remark(p_remark uuid, p_kind text, p_title text, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r remarks%rowtype; v_me uuid;
begin
  select * into r from remarks where id = p_remark for update;
  if not found then perform fail('Remark not found.', 'P0002'); end if;
  v_me := require_member(r.household_id);
  if r.author_member_id is distinct from v_me then perform fail('Only the person who raised it can edit it.', '42501'); end if;
  if r.status in ('resolved', 'dismissed') then perform fail('Reopen it before editing.'); end if;
  if p_kind not in ('feedback', 'complaint', 'suggestion', 'question') then perform fail('Choose feedback, complaint, suggestion or question.'); end if;
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Sum it up in a few words.'); end if;
  if p_body is not null and char_length(p_body) > 3000 then perform fail('Keep it under 3000 characters.'); end if;
  update remarks set kind = p_kind, title = trim(p_title), body = nullif(trim(p_body), ''), edited_at = now() where id = p_remark;
end $$;

create or replace function public.set_remark_status(p_remark uuid, p_status text, p_resolution text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r remarks%rowtype; v_me uuid;
begin
  select * into r from remarks where id = p_remark for update;
  if not found then perform fail('Remark not found.', 'P0002'); end if;
  v_me := require_member(r.household_id);
  if p_status not in ('open', 'discussing', 'resolved', 'dismissed') then perform fail('Unknown status.'); end if;
  if p_status = 'resolved' and (p_resolution is null or char_length(trim(p_resolution)) = 0) then
    perform fail('Write down what was agreed, so everyone knows how it was resolved.');
  end if;
  if p_status = 'dismissed' and r.author_member_id is distinct from v_me and not is_household_owner(r.household_id) then
    perform fail('Only the person who raised it, or the owner, can dismiss it.', '42501');
  end if;
  if p_resolution is not null and char_length(p_resolution) > 1000 then perform fail('Keep the resolution under 1000 characters.'); end if;
  if p_status = r.status then return; end if;
  update remarks set status = p_status,
    resolution = case when p_status in ('resolved', 'dismissed') then nullif(trim(p_resolution), '') end,
    resolved_at = case when p_status in ('resolved', 'dismissed') then now() end,
    resolved_by_member_id = case when p_status in ('resolved', 'dismissed') then v_me end
  where id = p_remark;
end $$;

create or replace function public.convert_remark_to_chore(
  p_remark uuid, p_title text, p_assigned_member uuid default null, p_due_date date default null,
  p_category text default 'other', p_priority text default 'medium'
) returns uuid language plpgsql security definer set search_path = public as $$
declare r remarks%rowtype; v_me uuid; v_id uuid;
begin
  select * into r from remarks where id = p_remark for update;
  if not found then perform fail('Remark not found.', 'P0002'); end if;
  v_me := require_member(r.household_id);
  if r.converted_to_id is not null then perform fail('This remark has already been turned into a ' || case r.converted_to_type when 'chore' then 'chore' else 'repair' end || '.'); end if;
  v_id := create_chore(r.household_id, p_title, p_due_date, p_assigned_member,
                       concat_ws(E'\n\n', r.body, 'From the remark “' || r.title || '”.'), p_category, p_priority, null);
  update remarks set converted_to_type = 'chore', converted_to_id = v_id, status = 'resolved',
    resolution = 'Turned into a chore: ' || trim(p_title), resolved_at = now(), resolved_by_member_id = v_me
  where id = p_remark;
  return v_id;
end $$;

create or replace function public.convert_remark_to_issue(
  p_remark uuid, p_title text, p_category text default 'other', p_location text default null,
  p_priority text default 'medium', p_responsibility text default 'undecided'
) returns uuid language plpgsql security definer set search_path = public as $$
declare r remarks%rowtype; v_me uuid; v_id uuid;
begin
  select * into r from remarks where id = p_remark for update;
  if not found then perform fail('Remark not found.', 'P0002'); end if;
  v_me := require_member(r.household_id);
  if r.converted_to_id is not null then perform fail('This remark has already been turned into a ' || case r.converted_to_type when 'chore' then 'chore' else 'repair' end || '.'); end if;
  v_id := report_issue(r.household_id, p_title, r.body, p_category, p_location, p_priority, p_responsibility, null);
  update maintenance_issues set source_remark_id = p_remark where id = v_id;
  update remarks set converted_to_type = 'maintenance', converted_to_id = v_id, status = 'resolved',
    resolution = 'Reported as a repair: ' || trim(p_title), resolved_at = now(), resolved_by_member_id = v_me
  where id = p_remark;
  return v_id;
end $$;

create or replace function public.delete_remark(p_remark uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r remarks%rowtype; v_me uuid;
begin
  select * into r from remarks where id = p_remark for update;
  if not found then perform fail('Remark not found.', 'P0002'); end if;
  v_me := require_member(r.household_id);
  if r.author_member_id is distinct from v_me and not is_household_owner(r.household_id) then
    perform fail('Only the person who raised it, or the owner, can delete it.', '42501');
  end if;
  delete from comments where target_type = 'remark' and target_id = p_remark;
  update documents set deleted_at = now() where entity_type = 'remark' and entity_id = p_remark and deleted_at is null;
  delete from remarks where id = p_remark;
end $$;

-- ---------- comments on the new targets ---------------------------------

create or replace function public.add_comment(p_household uuid, p_target_type text, p_target_id uuid, p_body text, p_parent uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_ok boolean; v_parent comments%rowtype; v_id uuid;
begin
  v_me := require_member(p_household);
  if p_body is null or char_length(trim(p_body)) = 0 then perform fail('Write something first.'); end if;
  if char_length(p_body) > 2000 then perform fail('Keep comments under 2000 characters.'); end if;
  v_ok := case p_target_type
    when 'chore' then exists (select 1 from chores where id = p_target_id and household_id = p_household)
    when 'house_event' then exists (select 1 from house_events where id = p_target_id and household_id = p_household)
    when 'announcement' then exists (select 1 from announcements where id = p_target_id and household_id = p_household)
    when 'remark' then exists (select 1 from remarks where id = p_target_id and household_id = p_household)
    when 'maintenance' then exists (select 1 from maintenance_issues where id = p_target_id and household_id = p_household)
    else false end;
  if not v_ok then perform fail('That item does not exist in this household.', 'P0002'); end if;
  if p_parent is not null then
    select * into v_parent from comments where id = p_parent;
    if not found or v_parent.target_id <> p_target_id or v_parent.target_type <> p_target_type then
      perform fail('You can only reply to a comment on the same item.');
    end if;
  end if;
  insert into comments (household_id, target_type, target_id, parent_id, author_member_id, body)
  values (p_household, p_target_type, p_target_id, coalesce(v_parent.parent_id, v_parent.id), v_me, trim(p_body))
  returning id into v_id;
  return v_id;
end $$;

-- ---------- views -------------------------------------------------------

create view public.v_announcements with (security_invoker = true) as
select a.*,
       (select count(*) from announcement_reads r where r.announcement_id = a.id)::int as read_count,
       (select count(*) from household_members m where m.household_id = a.household_id and m.status = 'active')::int as member_count,
       exists (select 1 from announcement_reads r join household_members m on m.id = r.member_id
               where r.announcement_id = a.id and m.user_id = auth.uid()) as read_by_me,
       (select count(*) from comments c where c.target_type = 'announcement' and c.target_id = a.id and c.deleted_at is null)::int as comment_count
from public.announcements a;
grant select on public.v_announcements to authenticated;

create view public.v_remarks with (security_invoker = true) as
select r.*,
       (select count(*) from comments c where c.target_type = 'remark' and c.target_id = r.id and c.deleted_at is null)::int as comment_count
from public.remarks r;
grant select on public.v_remarks to authenticated;

create view public.v_maintenance with (security_invoker = true) as
select i.*,
       e.status as expense_status,
       (select count(*) from comments c where c.target_type = 'maintenance' and c.target_id = i.id and c.deleted_at is null)::int as comment_count
from public.maintenance_issues i
left join public.shared_expenses e on e.id = i.expense_id;
grant select on public.v_maintenance to authenticated;

-- ---------- grants (this migration's functions only) ---------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'post_announcement', 'update_announcement', 'set_announcement_pinned', 'delete_announcement', 'mark_announcements_read',
      'validate_issue', 'report_issue', 'update_issue', 'set_issue_status', 'record_maintenance_expense', 'delete_issue',
      'create_remark', 'update_remark', 'set_remark_status', 'convert_remark_to_chore', 'convert_remark_to_issue', 'delete_remark',
      'add_comment')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.post_announcement(uuid, text, text, boolean, boolean),
  public.update_announcement(uuid, text, text, boolean),
  public.set_announcement_pinned(uuid, boolean),
  public.delete_announcement(uuid),
  public.mark_announcements_read(uuid, uuid[]),
  public.report_issue(uuid, text, text, text, text, text, text, uuid),
  public.update_issue(uuid, text, text, text, text, text, text, uuid, text, text, timestamptz, numeric),
  public.set_issue_status(uuid, text, text, numeric),
  public.record_maintenance_expense(uuid, uuid, uuid, numeric, date, text, uuid[], numeric[], text),
  public.delete_issue(uuid),
  public.create_remark(uuid, text, text, text),
  public.update_remark(uuid, text, text, text),
  public.set_remark_status(uuid, text, text),
  public.convert_remark_to_chore(uuid, text, uuid, date, text, text),
  public.convert_remark_to_issue(uuid, text, text, text, text, text),
  public.delete_remark(uuid),
  public.add_comment(uuid, text, uuid, text, uuid)
to authenticated;
