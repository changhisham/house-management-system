-- =====================================================================
-- HomeBase · rotation turns that last the whole week (or month)
--
-- A rotation's turn_length is either
--   'day'    : the turn is due on one day (the original behaviour), or
--   'period' : the turn covers the whole period, e.g. Mon-Sun: "this week
--              it's me, next week it's you". The chore appears when the
--              period starts (chores.starts_on) and is due on its last day.
-- Turn order, reassignment and members leaving work exactly as before.
-- Chore dates now use Malaysia time, so a new week starts at midnight in KL.
-- =====================================================================

alter table public.chore_rotations
  add column turn_length text not null default 'day' check (turn_length in ('day', 'period'));

alter table public.chores
  add column starts_on date,
  add constraint chores_period check (starts_on is null or due_date is null or starts_on <= due_date);

create or replace function public.generate_rotation_turns(p_rotation uuid, p_today date)
returns int language plpgsql security definer set search_path = public as $$
declare
  r chore_rotations%rowtype;
  v_card int;
  v_start date;
  v_due date;
  v_n int := 0;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found or not r.is_active then return 0; end if;
  v_card := cardinality(r.member_order);
  if v_card = 0 then return 0; end if;
  loop
    v_start := rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq);
    if r.turn_length = 'period' then
      -- A whole-period turn appears once its period has begun, and is due on the period's last day.
      exit when v_start > p_today or v_n >= 60;
      v_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq + 1) - 1;
    else
      v_due := v_start;
      exit when v_due > p_today + rotation_lookahead(r.frequency, r.interval_count) or v_n >= 60;
    end if;
    insert into chores (household_id, rotation_id, occurrence_seq, title, description, category, priority, starts_on, due_date,
                        assigned_member_id, rotation_member_id, remind_days_before, created_by)
    values (r.household_id, r.id, r.generated_count, r.title, r.description, r.category, r.priority,
            case when r.turn_length = 'period' then v_start end, v_due,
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

create or replace function public.sync_chores(p_household uuid)
returns int language plpgsql security definer set search_path = public as $$
declare r record; v_total int := 0;
begin
  perform require_member(p_household);
  for r in select id from chore_rotations where household_id = p_household and is_active order by created_at loop
    v_total := v_total + generate_rotation_turns(r.id, kl_today());
  end loop;
  return v_total;
end $$;

-- New signatures (one extra parameter): drop the old ones so callers never hit an ambiguous overload.
drop function public.create_chore_rotation(uuid, text, text, date, uuid[], int, text, text, text, int);
drop function public.update_chore_rotation(uuid, text, text, int, date, uuid[], uuid, text, text, text, int);

create or replace function public.create_chore_rotation(
  p_household uuid, p_title text, p_frequency text, p_start_date date, p_members uuid[],
  p_interval int default 1, p_description text default null, p_category text default 'other',
  p_priority text default 'medium', p_remind_days_before int default null, p_turn_length text default 'day'
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_member(p_household);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if p_frequency not in ('daily', 'weekly', 'monthly') then perform fail('Choose daily, weekly or monthly.'); end if;
  if p_interval is null or p_interval < 1 or p_interval > 12 then perform fail('Repeat every 1 to 12 periods.'); end if;
  if p_turn_length not in ('day', 'period') then perform fail('Choose how long each turn lasts.'); end if;
  if p_start_date is null then perform fail('Choose the date of the first turn.'); end if;
  if p_start_date < kl_today() - 31 then perform fail('The first turn can be at most a month in the past.'); end if;
  perform assert_member_order(p_household, p_members);
  insert into chore_rotations (household_id, title, description, category, priority, frequency, interval_count,
                               anchor_date, member_order, remind_days_before, turn_length, created_by)
  values (p_household, trim(p_title), nullif(trim(p_description), ''), p_category, p_priority, p_frequency, p_interval,
          p_start_date, p_members, p_remind_days_before, case when p_frequency = 'daily' then 'day' else p_turn_length end, auth.uid())
  returning id into v_id;
  perform generate_rotation_turns(v_id, kl_today());
  return v_id;
end $$;

-- p_next_due: start (whole-period) or due date (one-day) of the next turn not yet on the board.
create or replace function public.update_chore_rotation(
  p_rotation uuid, p_title text, p_frequency text, p_interval int, p_next_due date, p_members uuid[],
  p_next_member uuid default null, p_description text default null, p_category text default 'other',
  p_priority text default 'medium', p_remind_days_before int default null, p_turn_length text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  r chore_rotations%rowtype;
  v_current_next uuid;
  v_idx int;
  v_old_due date;
  v_length text;
  v_reanchor boolean;
begin
  select * into r from chore_rotations where id = p_rotation for update;
  if not found then perform fail('Rotation not found.', 'P0002'); end if;
  perform require_member(r.household_id);
  perform validate_chore_fields(p_category, p_priority, p_remind_days_before);
  if p_frequency not in ('daily', 'weekly', 'monthly') then perform fail('Choose daily, weekly or monthly.'); end if;
  if p_interval is null or p_interval < 1 or p_interval > 12 then perform fail('Repeat every 1 to 12 periods.'); end if;
  if p_turn_length is not null and p_turn_length not in ('day', 'period') then perform fail('Choose how long each turn lasts.'); end if;
  if p_next_due is null then perform fail('Choose the date of the next turn.'); end if;
  perform assert_member_order(r.household_id, p_members);
  v_length := case when p_frequency = 'daily' then 'day' else coalesce(p_turn_length, r.turn_length) end;

  if p_next_member is not null then
    v_idx := array_position(p_members, p_next_member);
    if v_idx is null then perform fail('The person who goes next must be in the rotation.'); end if;
  else
    if cardinality(r.member_order) > 0 then v_current_next := r.member_order[r.next_index + 1]; end if;
    v_idx := coalesce(array_position(p_members, v_current_next), 1);
  end if;

  v_old_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq);
  v_reanchor := p_next_due is distinct from v_old_due or p_frequency <> r.frequency or p_interval <> r.interval_count or v_length <> r.turn_length;
  update chore_rotations set
    title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category, priority = p_priority,
    remind_days_before = p_remind_days_before, member_order = p_members, next_index = v_idx - 1,
    frequency = p_frequency, interval_count = p_interval, turn_length = v_length,
    anchor_date = case when v_reanchor then p_next_due else anchor_date end,
    anchor_seq = case when v_reanchor then generated_count else anchor_seq end
  where id = p_rotation;

  -- Turns already on the board keep their dates and person, but pick up the new wording.
  update chores set title = trim(p_title), description = nullif(trim(p_description), ''), category = p_category,
                    priority = p_priority, remind_days_before = p_remind_days_before
   where rotation_id = p_rotation and status in ('todo', 'in_progress');

  perform generate_rotation_turns(p_rotation, kl_today());
end $$;

-- Resume from the first scheduled date on or after today (Malaysia time).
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
  v_steps := r.generated_count - r.anchor_seq;
  loop
    v_due := rotation_due(r.frequency, r.interval_count, r.anchor_date, v_steps);
    exit when v_due >= kl_today() or v_steps > r.generated_count - r.anchor_seq + 5000;
    v_steps := v_steps + 1;
  end loop;
  update chore_rotations set is_active = true, anchor_date = v_due, anchor_seq = generated_count where id = p_rotation;
  perform generate_rotation_turns(p_rotation, kl_today());
end $$;

-- The view lists r.* at creation time, so it's rebuilt to include turn_length, plus who's on duty now.
drop view public.v_chore_rotations;
create view public.v_chore_rotations with (security_invoker = true) as
select r.*,
       case when r.is_active then rotation_due(r.frequency, r.interval_count, r.anchor_date, r.generated_count - r.anchor_seq) end as next_due,
       case when cardinality(r.member_order) > 0 then r.member_order[r.next_index + 1] end as next_member_id,
       (select count(*) from chores c where c.rotation_id = r.id and c.status in ('todo', 'in_progress'))::int as open_turns,
       (select count(*) from chores c where c.rotation_id = r.id and c.status = 'done')::int as done_turns,
       (select max(c.completed_at) from chores c where c.rotation_id = r.id) as last_done_at,
       (select c.assigned_member_id from chores c
         where c.rotation_id = r.id and c.starts_on is not null and c.starts_on <= kl_today() and c.due_date >= kl_today()
         order by c.occurrence_seq desc limit 1) as current_member_id,
       (select c.due_date from chores c
         where c.rotation_id = r.id and c.starts_on is not null and c.starts_on <= kl_today() and c.due_date >= kl_today()
         order by c.occurrence_seq desc limit 1) as current_until
from public.chore_rotations r;
revoke all on public.v_chore_rotations from anon, authenticated, public;
grant select on public.v_chore_rotations to authenticated;
grant execute on function public.kl_today() to authenticated;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('create_chore_rotation', 'update_chore_rotation')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function
  public.create_chore_rotation(uuid, text, text, date, uuid[], int, text, text, text, int, text),
  public.update_chore_rotation(uuid, text, text, int, date, uuid[], uuid, text, text, text, int, text)
to authenticated;
