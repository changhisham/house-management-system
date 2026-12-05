-- =====================================================================
-- HomeBase · Phase 3: chores, rotations, house events, comments
--
-- Rotation integrity: a rotation pre-creates each turn (a `chores` row
-- with rotation_id + occurrence_seq) and assigns it from member_order at
-- next_index. Only turn generation moves next_index. A manual reassignment
-- changes chores.assigned_member_id only, and rotation_member_id keeps
-- whose turn it really was, so the sequence can never be corrupted.
--
-- Due dates are computed from an anchor (anchor_date for turn anchor_seq)
-- rather than added step by step, so monthly turns on the 29th to 31st never drift.
-- =====================================================================

-- ---------- settings ----------------------------------------------------

alter table public.household_settings
  add column chore_reminder_days int not null default 1 check (chore_reminder_days between 0 and 14);
grant update (chore_reminder_days) on public.household_settings to authenticated;

-- ---------- tables ------------------------------------------------------

create table public.chore_rotations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  category text not null default 'other' check (category in ('kitchen', 'bathroom', 'living_room', 'garbage', 'floor', 'laundry', 'other')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  interval_count int not null default 1 check (interval_count between 1 and 12),
  anchor_date date not null,
  anchor_seq int not null default 0 check (anchor_seq >= 0),
  generated_count int not null default 0 check (generated_count >= 0),
  member_order uuid[] not null,
  next_index int not null default 0 check (next_index >= 0),
  remind_days_before int check (remind_days_before is null or remind_days_before between 0 and 14),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rotations_order check (cardinality(member_order) <= 20 and (cardinality(member_order) >= 1 or not is_active)),
  constraint rotations_next_index check (next_index < greatest(cardinality(member_order), 1)),
  constraint rotations_anchor check (anchor_seq <= generated_count)
);
create index chore_rotations_household on public.chore_rotations (household_id);
create trigger chore_rotations_updated before update on public.chore_rotations for each row execute function public.set_updated_at();

create table public.chores (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  rotation_id uuid references public.chore_rotations (id) on delete set null,
  occurrence_seq int check (occurrence_seq is null or occurrence_seq >= 0),
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  category text not null default 'other' check (category in ('kitchen', 'bathroom', 'living_room', 'garbage', 'floor', 'laundry', 'other')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  due_date date,
  assigned_member_id uuid references public.household_members (id) on delete set null,
  -- Whose turn the rotation gave it to. It never changes, even after reassignment.
  rotation_member_id uuid references public.household_members (id) on delete set null,
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'done', 'skipped', 'cancelled')),
  status_note text check (status_note is null or char_length(status_note) <= 500),
  completed_at timestamptz,
  completed_by_member_id uuid references public.household_members (id) on delete set null,
  remind_days_before int check (remind_days_before is null or remind_days_before between 0 and 14),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chores_done_fields check ((status = 'done') = (completed_at is not null)),
  unique (rotation_id, occurrence_seq)
);
create index chores_household_due on public.chores (household_id, due_date);
create index chores_household_status on public.chores (household_id, status);
create index chores_assignee on public.chores (assigned_member_id) where status in ('todo', 'in_progress');
create trigger chores_updated before update on public.chores for each row execute function public.set_updated_at();

create table public.house_events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  location text check (location is null or char_length(location) <= 160),
  category text not null default 'other' check (category in ('gathering', 'visitor', 'landlord', 'maintenance', 'inspection', 'reminder', 'other')),
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  recurrence text not null default 'none' check (recurrence in ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  recurrence_interval int not null default 1 check (recurrence_interval between 1 and 12),
  recurrence_until date,
  remind_minutes_before int check (remind_minutes_before is null or remind_minutes_before between 0 and 40320),
  created_by_member_id uuid references public.household_members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_range check (end_at >= start_at),
  constraint events_until check (recurrence_until is null or (recurrence <> 'none' and recurrence_until >= start_at::date))
);
create index house_events_household_start on public.house_events (household_id, start_at);
create trigger house_events_updated before update on public.house_events for each row execute function public.set_updated_at();

-- Generic discussion thread. Later phases add more target types.
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  target_type text not null check (target_type in ('chore', 'house_event')),
  target_id uuid not null,
  parent_id uuid references public.comments (id) on delete cascade,
  author_member_id uuid references public.household_members (id) on delete set null,
  body text not null,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint comments_body check (deleted_at is not null or char_length(trim(body)) between 1 and 2000)
);
create index comments_target on public.comments (target_type, target_id, created_at);

-- ---------- RLS: members read; every write goes through an RPC -----------

do $$
declare t text;
begin
  foreach t in array array['chore_rotations', 'chores', 'house_events', 'comments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_household_member(household_id))', t || '_select', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_activity()', t || '_audit', t);
  end loop;
end $$;

-- ---------- rotation maths ----------------------------------------------

create or replace function public.rotation_due(p_frequency text, p_interval int, p_anchor date, p_steps int)
returns date language sql immutable set search_path = public, pg_temp as $$
  select case p_frequency
    when 'daily' then p_anchor + p_steps * p_interval
    when 'weekly' then p_anchor + p_steps * p_interval * 7
    else (p_anchor + make_interval(months => p_steps * p_interval))::date
  end
$$;

-- How far ahead a turn appears on the board: up to a week, never more than one period.
create or replace function public.rotation_lookahead(p_frequency text, p_interval int)
returns int language sql immutable set search_path = public, pg_temp as $$
  select least(7, case p_frequency when 'daily' then p_interval when 'weekly' then 7 * p_interval else 28 * p_interval end - 1)
$$;

create or replace function public.assert_member_order(p_household uuid, p_members uuid[])
returns void language plpgsql stable security definer set search_path = public as $$
declare m uuid;
begin
  if p_members is null or cardinality(p_members) = 0 then perform fail('Choose at least one housemate for the rotation.'); end if;
  if cardinality(p_members) > 20 then perform fail('A rotation can have at most 20 people.'); end if;
  if (select count(distinct x) from unnest(p_members) x) <> cardinality(p_members) then
    perform fail('Each housemate can appear only once in a rotation.');
  end if;
  foreach m in array p_members loop
    perform assert_active_member(p_household, m, 'Everyone in the rotation');
  end loop;
end $$;

-- Create every turn that is due by p_today plus the lookahead. Idempotent, and serialised by the row lock.
create or replace function public.generate_rotation_turns(p_rotation uuid, p_today date)
returns int language plpgsql security definer set search_path = public as $$
declare
  r chore_rotations%rowtype;
  v_card int;
  v_due date;
  v_n int := 0;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found or not r.is_active then return 0; end if;
  v_card := cardinality(r.member_order);
  if v_card = 0 then return 0; end if;
  loop
    v_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq);
    exit when v_due > p_today + rotation_lookahead(r.frequency, r.interval_count) or v_n >= 60;
    insert into chores (household_id, rotation_id, occurrence_seq, title, description, category, priority, due_date,
                        assigned_member_id, rotation_member_id, remind_days_before, created_by)
    values (r.household_id, r.id, r.generated_count, r.title, r.description, r.category, r.priority, v_due,
            r.member_order[r.next_index + 1], r.member_order[r.next_index + 1], r.remind_days_before, r.created_by)
    on conflict (rotation_id, occurrence_seq) do nothing;
    r.generated_count := r.generated_count + 1;
    r.next_index := (r.next_index + 1) % v_card;
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    update chore_rotations set generated_count = r.generated_count, next_index = r.next_index where id = r.id;
  end if;
  return v_n;
end $$;

-- Called by the app when it opens: brings every active rotation up to date.
create or replace function public.sync_chores(p_household uuid)
returns int language plpgsql security definer set search_path = public as $$
declare r record; v_total int := 0;
begin
  perform require_member(p_household);
  for r in select id from chore_rotations where household_id = p_household and is_active order by created_at loop
    v_total := v_total + generate_rotation_turns(r.id, current_date);
  end loop;
  return v_total;
end $$;

-- ---------- rotations ---------------------------------------------------

create or replace function public.validate_chore_fields(p_category text, p_priority text, p_remind int)
returns void language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_category not in ('kitchen', 'bathroom', 'living_room', 'garbage', 'floor', 'laundry', 'other') then perform fail('Unknown chore category.'); end if;
  if p_priority not in ('low', 'medium', 'high', 'urgent') then perform fail('Unknown priority.'); end if;
  if p_remind is not null and (p_remind < 0 or p_remind > 14) then perform fail('Reminders can be 0 to 14 days before.'); end if;
end $$;

create or replace function public.create_chore_rotation(
  p_household uuid, p_title text, p_frequency text, p_start_date date, p_members uuid[],
  p_interval int default 1, p_description text default null, p_category text default 'other',
  p_priority text default 'medium', p_remind_days_before int default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if p_frequency not in ('daily', 'weekly', 'monthly') then perform fail('Choose daily, weekly or monthly.'); end if;
  if p_interval is null or p_interval < 1 or p_interval > 12 then perform fail('Repeat every 1 to 12 periods.'); end if;
  if p_start_date is null then perform fail('Choose the date of the first turn.'); end if;
  if p_start_date < current_date - 31 then perform fail('The first turn can be at most a month in the past.'); end if;
  perform assert_member_order(p_household, p_members);
  insert into chore_rotations (household_id, title, description, category, priority, frequency, interval_count,
                               anchor_date, member_order, remind_days_before, created_by)
  values (p_household, trim(p_title), nullif(trim(p_description), ''), p_category, p_priority, p_frequency, p_interval,
          p_start_date, p_members, p_remind_days_before, auth.uid())
  returning id into v_id;
  perform generate_rotation_turns(v_id, current_date);
  return v_id;
end $$;

-- p_next_due: date of the next turn not yet on the board. p_next_member: who takes it
-- (null keeps whoever was already next, if they are still in the rotation).
create or replace function public.update_chore_rotation(
  p_rotation uuid, p_title text, p_frequency text, p_interval int, p_next_due date, p_members uuid[],
  p_next_member uuid default null, p_description text default null, p_category text default 'other',
  p_priority text default 'medium', p_remind_days_before int default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  r chore_rotations%rowtype;
  v_current_next uuid;
  v_idx int;
  v_old_due date;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found then perform fail('Rotation not found.', 'P0002'); end if;
  perform require_member(r.household_id);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if p_frequency not in ('daily', 'weekly', 'monthly') then perform fail('Choose daily, weekly or monthly.'); end if;
  if p_interval is null or p_interval < 1 or p_interval > 12 then perform fail('Repeat every 1 to 12 periods.'); end if;
  if p_next_due is null then perform fail('Choose the date of the next turn.'); end if;
  perform assert_member_order(r.household_id, p_members);

  if p_next_member is not null then
    v_idx := array_position(p_members, p_next_member);
    if v_idx is null then perform fail('The person who goes next must be in the rotation.'); end if;
  else
    if cardinality(r.member_order) > 0 then v_current_next := r.member_order[r.next_index + 1]; end if;
    v_idx := coalesce(array_position(p_members, v_current_next), 1);
  end if;

  v_old_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq);
  update chore_rotations set
    title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category, priority = p_priority,
    remind_days_before = p_remind_days_before, member_order = p_members, next_index = v_idx - 1,
    frequency = p_frequency, interval_count = p_interval,
    anchor_date = case when p_next_due is distinct from v_old_due or p_frequency <> r.frequency or p_interval <> r.interval_count then p_next_due else anchor_date end,
    anchor_seq = case when p_next_due is distinct from v_old_due or p_frequency <> r.frequency or p_interval <> r.interval_count then generated_count else anchor_seq end
  where id = p_rotation;

  -- Turns already on the board keep their date and person, but pick up the new wording.
  update chores set title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category,
                    priority = p_priority, remind_days_before = p_remind_days_before
   where rotation_id = p_rotation and status in ('todo', 'in_progress');

  perform generate_rotation_turns(p_rotation, current_date);
end $$;

create or replace function public.set_rotation_active(p_rotation uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r chore_rotations%rowtype; v_steps int; v_due date;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found then perform fail('Rotation not found.', 'P0002'); end if;
  perform require_member(r.household_id);
  if p_active = r.is_active then return; end if;
  if not p_active then
    update chore_rotations set is_active = false where id = p_rotation;
    return;
  end if;
  if cardinality(r.member_order) = 0 then perform fail('Add at least one housemate before resuming.'); end if;
  -- Resume from the first scheduled date on or after today, without creating a backlog of missed turns.
  v_steps := r.generated_count - r.anchor_seq;
  loop
    v_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, v_steps);
    exit when v_due >= current_date or v_steps > r.generated_count - r.anchor_seq + 5000;
    v_steps := v_steps + 1;
  end loop;
  update chore_rotations set is_active = true, anchor_date = v_due, anchor_seq = generated_count where id = p_rotation;
  perform generate_rotation_turns(p_rotation, current_date);
end $$;

create or replace function public.delete_chore_rotation(p_rotation uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r chore_rotations%rowtype;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found then perform fail('Rotation not found.', 'P0002'); end if;
  perform require_owner(r.household_id);
  -- Open turns go; finished ones stay in the history.
  delete from chores where rotation_id = p_rotation and status in ('todo', 'in_progress');
  delete from chore_rotations where id = p_rotation;
end $$;

-- ---------- chores ------------------------------------------------------

create or replace function public.create_chore(
  p_household uuid, p_title text, p_due_date date default null, p_assigned_member uuid default null,
  p_description text default null, p_category text default 'other', p_priority text default 'medium',
  p_remind_days_before int default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if p_assigned_member is not null then perform assert_active_member(p_household, p_assigned_member, 'The person doing it'); end if;
  insert into chores (household_id, title, description, category, priority, due_date, assigned_member_id, remind_days_before, created_by)
  values (p_household, trim(p_title), nullif(trim(p_description), ''), p_category, p_priority, p_due_date, p_assigned_member,
          p_remind_days_before, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_chore(
  p_chore uuid, p_title text, p_due_date date default null, p_description text default null,
  p_category text default 'other', p_priority text default 'medium', p_remind_days_before int default null
) returns void language plpgsql security definer set search_path = public as $$
declare c chores%rowtype;
begin
  select * into c from chores where id = p_chore for update;
  if not found then perform fail('Chore not found.', 'P0002'); end if;
  perform require_member(c.household_id);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if c.rotation_id is not null and p_due_date is distinct from c.due_date then
    perform fail('A rotation turn keeps its scheduled date. Change the rotation schedule instead.');
  end if;
  update chores set title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category,
                    priority = p_priority, due_date = p_due_date, remind_days_before = p_remind_days_before
   where id = p_chore;
end $$;

-- Manual (re)assignment. The rotation sequence is deliberately untouched.
create or replace function public.assign_chore(p_chore uuid, p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c chores%rowtype;
begin
  select * into c from chores where id = p_chore for update;
  if not found then perform fail('Chore not found.', 'P0002'); end if;
  perform require_member(c.household_id);
  if c.status not in ('todo', 'in_progress') then perform fail('Only open chores can be reassigned.'); end if;
  if p_member is not null then perform assert_active_member(c.household_id, p_member, 'The person doing it'); end if;
  update chores set assigned_member_id = p_member where id = p_chore;
end $$;

create or replace function public.set_chore_status(p_chore uuid, p_status text, p_note text default null, p_completed_by uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare c chores%rowtype; v_me uuid; v_by uuid;
begin
  select * into c from chores where id = p_chore for update;
  if not found then perform fail('Chore not found.', 'P0002'); end if;
  v_me := require_member(c.household_id);
  if p_status not in ('todo', 'in_progress', 'done', 'skipped', 'cancelled') then perform fail('Unknown status.'); end if;
  if p_status = 'cancelled' and c.rotation_id is not null then perform fail('Skip a rotation turn instead of cancelling it.'); end if;
  if p_status = 'skipped' and c.rotation_id is null then perform fail('Only rotation turns can be skipped. Cancel the chore instead.'); end if;
  if p_note is not null and char_length(p_note) > 500 then perform fail('Keep the note under 500 characters.'); end if;
  if p_status = c.status then return; end if;
  if p_status = 'done' then
    v_by := coalesce(p_completed_by, v_me);
    perform assert_active_member(c.household_id, v_by, 'The person who did it');
    update chores set status = 'done', completed_at = now(), completed_by_member_id = v_by, status_note = nullif(trim(p_note), '')
     where id = p_chore;
  else
    update chores set status = p_status, completed_at = null, completed_by_member_id = null,
                      status_note = case when p_status in ('skipped', 'cancelled') then nullif(trim(p_note), '') end
     where id = p_chore;
  end if;
end $$;

create or replace function public.delete_chore(p_chore uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c chores%rowtype;
begin
  select * into c from chores where id = p_chore for update;
  if not found then perform fail('Chore not found.', 'P0002'); end if;
  perform require_member(c.household_id);
  if not is_household_owner(c.household_id) and (c.rotation_id is not null or c.created_by is distinct from auth.uid()) then
    perform fail('Only the owner, or whoever added a one-off chore, can delete it.', '42501');
  end if;
  delete from comments where target_type = 'chore' and target_id = p_chore;
  update documents set deleted_at = now() where entity_type = 'chore' and entity_id = p_chore and deleted_at is null;
  delete from chores where id = p_chore;
end $$;

-- When someone leaves: take them out of every rotation without changing whose turn is next,
-- and unassign their open chores.
create or replace function public.on_member_left() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; v_pos int; v_order uuid[]; v_next int;
begin
  if new.status = 'left' and old.status = 'active' then
    for r in select * from chore_rotations where household_id = new.household_id and new.id = any (member_order) for update loop
      v_pos := array_position(r.member_order, new.id) - 1;
      v_order := array_remove(r.member_order, new.id);
      v_next := r.next_index;
      if v_pos < v_next then v_next := v_next - 1; end if;
      if cardinality(v_order) = 0 then
        update chore_rotations set member_order = v_order, next_index = 0, is_active = false where id = r.id;
      else
        update chore_rotations set member_order = v_order, next_index = v_next % cardinality(v_order) where id = r.id;
      end if;
    end loop;
    update chores set assigned_member_id = null
     where household_id = new.household_id and assigned_member_id = new.id and status in ('todo', 'in_progress');
  end if;
  return new;
end $$;
create trigger household_members_left after update of status on public.household_members
  for each row execute function public.on_member_left();

-- ---------- house events ------------------------------------------------

create or replace function public.validate_event(
  p_title text, p_category text, p_start_at timestamptz, p_end_at timestamptz,
  p_recurrence text, p_interval int, p_until date, p_remind int
) returns void language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Give the event a title.'); end if;
  if p_category not in ('gathering', 'visitor', 'landlord', 'maintenance', 'inspection', 'reminder', 'other') then perform fail('Unknown event type.'); end if;
  if p_start_at is null or p_end_at is null then perform fail('Choose when it starts and ends.'); end if;
  if p_end_at < p_start_at then perform fail('The event must end after it starts.'); end if;
  if p_recurrence not in ('none', 'daily', 'weekly', 'monthly', 'yearly') then perform fail('Unknown repeat option.'); end if;
  if p_interval is null or p_interval < 1 or p_interval > 12 then perform fail('Repeat every 1 to 12 periods.'); end if;
  if p_until is not null and p_recurrence = 'none' then perform fail('Only repeating events can have an end date.'); end if;
  if p_until is not null and p_until < p_start_at::date then perform fail('The repeat must end after the first event.'); end if;
  if p_remind is not null and (p_remind < 0 or p_remind > 40320) then perform fail('Reminders can be up to 4 weeks before.'); end if;
end $$;

create or replace function public.create_event(
  p_household uuid, p_title text, p_start_at timestamptz, p_end_at timestamptz,
  p_all_day boolean default false, p_category text default 'other', p_description text default null,
  p_location text default null, p_recurrence text default 'none', p_recurrence_interval int default 1,
  p_recurrence_until date default null, p_remind_minutes_before int default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_id uuid;
begin
  v_me := require_member(p_household);
  perform validate_event(p_title, p_category, p_start_at, p_end_at, p_recurrence, p_recurrence_interval, p_recurrence_until, p_remind_minutes_before);
  insert into house_events (household_id, title, description, location, category, start_at, end_at, all_day, recurrence,
                            recurrence_interval, recurrence_until, remind_minutes_before, created_by_member_id)
  values (p_household, trim(p_title), nullif(trim(p_description), ''), nullif(trim(p_location), ''), p_category, p_start_at, p_end_at,
          coalesce(p_all_day, false), p_recurrence, case when p_recurrence = 'none' then 1 else p_recurrence_interval end,
          p_recurrence_until, p_remind_minutes_before, v_me)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_event(
  p_event uuid, p_title text, p_start_at timestamptz, p_end_at timestamptz,
  p_all_day boolean default false, p_category text default 'other', p_description text default null,
  p_location text default null, p_recurrence text default 'none', p_recurrence_interval int default 1,
  p_recurrence_until date default null, p_remind_minutes_before int default null
) returns void language plpgsql security definer set search_path = public as $$
declare e house_events%rowtype;
begin
  select * into e from house_events where id = p_event for update;
  if not found then perform fail('Event not found.', 'P0002'); end if;
  perform require_member(e.household_id);
  perform validate_event(p_title, p_category, p_start_at, p_end_at, p_recurrence, p_recurrence_interval, p_recurrence_until, p_remind_minutes_before);
  update house_events set title = trim(p_title), description = nullif(trim(p_description), ''), location = nullif(trim(p_location), ''),
    category = p_category, start_at = p_start_at, end_at = p_end_at, all_day = coalesce(p_all_day, false), recurrence = p_recurrence,
    recurrence_interval = case when p_recurrence = 'none' then 1 else p_recurrence_interval end,
    recurrence_until = p_recurrence_until, remind_minutes_before = p_remind_minutes_before
  where id = p_event;
end $$;

create or replace function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e house_events%rowtype; v_me uuid;
begin
  select * into e from house_events where id = p_event for update;
  if not found then perform fail('Event not found.', 'P0002'); end if;
  v_me := require_member(e.household_id);
  if e.created_by_member_id is distinct from v_me and not is_household_owner(e.household_id) then
    perform fail('Only the owner, or whoever added the event, can delete it.', '42501');
  end if;
  delete from comments where target_type = 'house_event' and target_id = p_event;
  delete from house_events where id = p_event;
end $$;

-- ---------- comments ----------------------------------------------------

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

create or replace function public.edit_comment(p_comment uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare c comments%rowtype; v_me uuid;
begin
  select * into c from comments where id = p_comment for update;
  if not found or c.deleted_at is not null then perform fail('Comment not found.', 'P0002'); end if;
  v_me := require_member(c.household_id);
  if c.author_member_id is distinct from v_me then perform fail('You can only edit your own comments.', '42501'); end if;
  if p_body is null or char_length(trim(p_body)) = 0 then perform fail('Write something first.'); end if;
  if char_length(p_body) > 2000 then perform fail('Keep comments under 2000 characters.'); end if;
  update comments set body = trim(p_body), edited_at = now() where id = p_comment;
end $$;

create or replace function public.delete_comment(p_comment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c comments%rowtype; v_me uuid;
begin
  select * into c from comments where id = p_comment for update;
  if not found or c.deleted_at is not null then return; end if;
  v_me := require_member(c.household_id);
  if c.author_member_id is distinct from v_me and not is_household_owner(c.household_id) then
    perform fail('You can only delete your own comments.', '42501');
  end if;
  update comments set body = '', deleted_at = now() where id = p_comment;
end $$;

-- ---------- views -------------------------------------------------------

create view public.v_chore_rotations with (security_invoker = true) as
select r.*,
       case when r.is_active then rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq) end as next_due,
       case when cardinality(r.member_order) > 0 then r.member_order[r.next_index + 1] end as next_member_id,
       (select count(*) from chores c where c.rotation_id = r.id and c.status in ('todo', 'in_progress'))::int as open_turns,
       (select count(*) from chores c where c.rotation_id = r.id and c.status = 'done')::int as done_turns,
       (select max(c.completed_at) from chores c where c.rotation_id = r.id) as last_done_at
from public.chore_rotations r;
grant select on public.v_chore_rotations to authenticated;

-- ---------- grants ------------------------------------------------------

-- Only this migration's functions: earlier grants must stay intact.
-- Default privileges already withhold EXECUTE; this is belt and braces.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'rotation_due', 'rotation_lookahead', 'assert_member_order', 'generate_rotation_turns', 'sync_chores',
      'validate_chore_fields', 'create_chore_rotation', 'update_chore_rotation', 'set_rotation_active',
      'delete_chore_rotation', 'create_chore', 'update_chore', 'assign_chore', 'set_chore_status', 'delete_chore',
      'on_member_left', 'validate_event', 'create_event', 'update_event', 'delete_event',
      'add_comment', 'edit_comment', 'delete_comment')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.rotation_due(text, int, date, int),
  public.sync_chores(uuid),
  public.create_chore_rotation(uuid, text, text, date, uuid[], int, text, text, text, int),
  public.update_chore_rotation(uuid, text, text, int, date, uuid[], uuid, text, text, text, int),
  public.set_rotation_active(uuid, boolean),
  public.delete_chore_rotation(uuid),
  public.create_chore(uuid, text, date, uuid, text, text, text, int),
  public.update_chore(uuid, text, date, text, text, text, int),
  public.assign_chore(uuid, uuid),
  public.set_chore_status(uuid, text, text, uuid),
  public.delete_chore(uuid),
  public.create_event(uuid, text, timestamptz, timestamptz, boolean, text, text, text, text, int, date, int),
  public.update_event(uuid, text, timestamptz, timestamptz, boolean, text, text, text, text, int, date, int),
  public.delete_event(uuid),
  public.add_comment(uuid, text, uuid, text, uuid),
  public.edit_comment(uuid, text),
  public.delete_comment(uuid)
to authenticated;
