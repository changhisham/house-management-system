-- =====================================================================
-- HomeBase · repeating monthly bills and automatic rent months
--
-- Repeating bills: a template (category, name, provider, split, due day).
-- Each month it produces one run: a fixed-amount template creates the bill
-- straight away; a varying one (TNB, water…) waits for someone to enter the
-- amount, then creates the bill with the usual split. Runs are unique per
-- template and month, and bills use an idempotency key, so nothing is ever
-- created twice.
--
-- Automatic rent: when switched on in settings, each month's rent period is
-- created from everyone's usual share and the chosen collector. A month that
-- already has a period (even a voided one) is left alone.
--
-- Both run from sync_household(), which the app calls when it opens, using
-- Malaysia time so a new month starts at midnight in KL.
-- =====================================================================

-- ---------- settings ----------------------------------------------------

alter table public.household_settings
  add column auto_rent boolean not null default false,
  add column rent_collector_member_id uuid references public.household_members (id) on delete set null;
grant update (auto_rent, rent_collector_member_id) on public.household_settings to authenticated;

-- ---------- tables ------------------------------------------------------

create table public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  category_id uuid not null references public.bill_categories (id),
  title text not null check (char_length(trim(title)) between 1 and 100),
  provider text check (provider is null or char_length(provider) <= 80),
  amount numeric(12, 2) check (amount is null or amount > 0),          -- null = varies each month
  split_method text not null check (split_method in ('equal', 'percentage', 'custom')),
  members uuid[] not null check (cardinality(members) between 1 and 20),
  split_values numeric[],
  due_day int not null default 20 check (due_day between 1 and 28),
  next_month date not null check (extract(day from next_month) = 1),
  is_active boolean not null default true,
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint recurring_custom_needs_amount check (split_method <> 'custom' or amount is not null)
);
create index recurring_bills_household on public.recurring_bills (household_id) where is_active;
create trigger recurring_bills_updated before update on public.recurring_bills for each row execute function public.set_updated_at();

create table public.recurring_bill_runs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  recurring_bill_id uuid not null references public.recurring_bills (id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  status text not null check (status in ('created', 'awaiting', 'skipped')),
  bill_id uuid references public.bills (id) on delete set null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recurring_bill_id, period_month),
  constraint runs_created_has_bill check (status <> 'created' or bill_id is not null)
);
create index recurring_runs_awaiting on public.recurring_bill_runs (household_id) where status = 'awaiting';
create trigger recurring_bill_runs_updated before update on public.recurring_bill_runs for each row execute function public.set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['recurring_bills', 'recurring_bill_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_household_member(household_id))', t || '_select', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_activity()', t || '_audit', t);
  end loop;
end $$;

-- ---------- helpers -----------------------------------------------------

create or replace function public.kl_today() returns date
language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'Asia/Kuala_Lumpur')::date
$$;

create or replace function public.validate_recurring(
  p_household uuid, p_category uuid, p_title text, p_amount numeric, p_split_method text,
  p_members uuid[], p_values numeric[], p_due_day int
) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_title is null or char_length(trim(p_title)) = 0 then perform fail('Name the bill, e.g. “TNB”.'); end if;
  if not exists (select 1 from bill_categories where id = p_category and household_id = p_household) then perform fail('Choose a bill category.'); end if;
  if p_amount is not null then perform assert_money(p_amount, 'Amount'); end if;
  if p_due_day is null or p_due_day < 1 or p_due_day > 28 then perform fail('The due day must be between 1 and 28.'); end if;
  if p_split_method not in ('equal', 'percentage', 'custom') then perform fail('Unknown split.'); end if;
  if p_split_method = 'custom' and p_amount is null then perform fail('Custom amounts need a fixed bill amount. Use equal or percentage for bills that vary.'); end if;
  perform assert_split_members(p_household, p_members);
  -- Prove the split works now (for varying bills, against a sample amount).
  perform compute_splits(coalesce(p_amount, 100.00), p_split_method, p_members, p_values);
end $$;

-- Create (or prepare) one month's bill for a template. Returns the run status.
create or replace function public.run_recurring_bill(p_template uuid, p_month date)
returns text language plpgsql security definer set search_path = public as $$
declare
  t recurring_bills%rowtype;
  v_members uuid[];
  v_due date := make_date(extract(year from p_month)::int, extract(month from p_month)::int, 1);
  v_title text;
  v_bill uuid;
begin
  select * into t from recurring_bills where id = p_template;
  if exists (select 1 from recurring_bill_runs where recurring_bill_id = p_template and period_month = p_month) then return 'exists'; end if;
  v_due := make_date(extract(year from p_month)::int, extract(month from p_month)::int, t.due_day);
  v_title := t.title || ' ' || to_char(p_month, 'FMMonth YYYY');
  select coalesce(array_agg(m order by ord), '{}') into v_members
    from unnest(t.members) with ordinality u(m, ord)
   where exists (select 1 from household_members hm where hm.id = u.m and hm.household_id = t.household_id and hm.status = 'active');

  if t.amount is null then
    insert into recurring_bill_runs (household_id, recurring_bill_id, period_month, status)
    values (t.household_id, t.id, p_month, 'awaiting');
    perform notify(t.household_id, everyone(t.household_id), 'money', 'bill-to-enter',
      'Enter this month’s ' || t.title || ' bill', 'Add the amount when it arrives. The split is already set.', '/bills?tab=repeating', true);
    return 'awaiting';
  end if;
  -- Someone in a percentage/custom split has left: a person needs to decide the new split.
  if cardinality(v_members) = 0 or (t.split_method <> 'equal' and cardinality(v_members) <> cardinality(t.members)) then
    insert into recurring_bill_runs (household_id, recurring_bill_id, period_month, status, note)
    values (t.household_id, t.id, p_month, 'awaiting', 'The people sharing this bill changed. Check the split.');
    return 'awaiting';
  end if;
  v_bill := create_bill(t.household_id, t.category_id, v_title, t.amount, t.split_method, v_members,
                        case when t.split_method = 'equal' then null else t.split_values end,
                        t.provider, v_due, p_month, (p_month + interval '1 month' - interval '1 day')::date, t.notes,
                        null, null, null, null, 'recurring:' || t.id || ':' || to_char(p_month, 'YYYY-MM'));
  insert into recurring_bill_runs (household_id, recurring_bill_id, period_month, status, bill_id)
  values (t.household_id, t.id, p_month, 'created', v_bill);
  return 'created';
end $$;

-- Bring templates and rent up to date for "today" (Malaysia time). Internal; tests pass a date.
create or replace function public.sync_household_at(p_household uuid, p_today date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_today)::date;
  t record;
  v_bills int := 0;
  v_awaiting int := 0;
  v_rent boolean := false;
  s household_settings%rowtype;
  v_members uuid[];
  v_amounts numeric[];
  v_total numeric;
  r text;
  n int;
begin
  -- Repeating bills: every month from the template's next month up to this one (max 12 per sync).
  for t in select * from recurring_bills where household_id = p_household and is_active and next_month <= v_month order by created_at for update loop
    n := 0;
    while t.next_month <= v_month and n < 12 loop
      r := run_recurring_bill(t.id, t.next_month);
      if r = 'created' then v_bills := v_bills + 1; elsif r = 'awaiting' then v_awaiting := v_awaiting + 1; end if;
      t.next_month := (t.next_month + interval '1 month')::date;
      n := n + 1;
    end loop;
    update recurring_bills set next_month = t.next_month where id = t.id;
  end loop;

  -- Automatic rent for this month.
  select * into s from household_settings where household_id = p_household;
  if s.auto_rent and not exists (select 1 from rent_periods where household_id = p_household and period_month = v_month) then
    select array_agg(id order by sort_order), array_agg(default_rent_contribution order by sort_order), sum(default_rent_contribution)
      into v_members, v_amounts, v_total
      from household_members where household_id = p_household and status = 'active' and default_rent_contribution > 0;
    if v_total > 0 and exists (select 1 from household_members where id = s.rent_collector_member_id and household_id = p_household and status = 'active') then
      perform create_rent_period(p_household, v_month, v_total,
        make_date(extract(year from v_month)::int, extract(month from v_month)::int, s.rent_due_day),
        s.rent_collector_member_id, v_members, v_amounts, 'Set up automatically from everyone’s usual share.');
      v_rent := true;
    end if;
  end if;
  return jsonb_build_object('bills_created', v_bills, 'bills_to_enter', v_awaiting, 'rent_created', v_rent);
end $$;

create or replace function public.sync_household(p_household uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform require_member(p_household);
  return sync_household_at(p_household, kl_today());
end $$;

-- ---------- template RPCs -------------------------------------------------

create or replace function public.create_recurring_bill(
  p_household uuid, p_category uuid, p_title text, p_split_method text, p_members uuid[],
  p_values numeric[] default null, p_amount numeric default null, p_provider text default null,
  p_due_day int default 20, p_start_month date default null, p_notes text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_start date := date_trunc('month', coalesce(p_start_month, kl_today()))::date;
begin
  perform require_member(p_household);
  perform validate_recurring(p_household, p_category, p_title, p_amount, p_split_method, p_members, p_values, p_due_day);
  if v_start < date_trunc('month', kl_today())::date then perform fail('Start this month or later.'); end if;
  insert into recurring_bills (household_id, category_id, title, provider, amount, split_method, members, split_values, due_day, next_month, notes, created_by)
  values (p_household, p_category, trim(p_title), nullif(trim(p_provider), ''), p_amount, p_split_method, p_members,
          case when p_split_method = 'equal' then null else p_values end, p_due_day, v_start, nullif(trim(p_notes), ''), auth.uid())
  returning id into v_id;
  perform sync_household_at(p_household, kl_today());
  return v_id;
end $$;

create or replace function public.update_recurring_bill(
  p_template uuid, p_category uuid, p_title text, p_split_method text, p_members uuid[],
  p_values numeric[] default null, p_amount numeric default null, p_provider text default null,
  p_due_day int default 20, p_notes text default null
) returns void language plpgsql security definer set search_path = public as $$
declare t recurring_bills%rowtype;
begin
  select * into t from recurring_bills where id = p_template for update;
  if not found then perform fail('Repeating bill not found.', 'P0002'); end if;
  perform require_member(t.household_id);
  perform validate_recurring(t.household_id, p_category, p_title, p_amount, p_split_method, p_members, p_values, p_due_day);
  -- Applies from the next bill; bills already created keep their own amounts and splits.
  update recurring_bills set category_id = p_category, title = trim(p_title), provider = nullif(trim(p_provider), ''), amount = p_amount,
    split_method = p_split_method, members = p_members, split_values = case when p_split_method = 'equal' then null else p_values end,
    due_day = p_due_day, notes = nullif(trim(p_notes), '')
  where id = p_template;
end $$;

create or replace function public.set_recurring_active(p_template uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare t recurring_bills%rowtype; v_month date := date_trunc('month', kl_today())::date;
begin
  select * into t from recurring_bills where id = p_template for update;
  if not found then perform fail('Repeating bill not found.', 'P0002'); end if;
  perform require_member(t.household_id);
  -- Resuming never back-fills the months it was paused for.
  update recurring_bills set is_active = p_active,
    next_month = case when p_active and t.next_month < v_month then v_month else next_month end
  where id = p_template;
  if p_active then perform sync_household_at(t.household_id, kl_today()); end if;
end $$;

create or replace function public.delete_recurring_bill(p_template uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t recurring_bills%rowtype;
begin
  select * into t from recurring_bills where id = p_template for update;
  if not found then perform fail('Repeating bill not found.', 'P0002'); end if;
  perform require_member(t.household_id);
  if t.created_by is distinct from auth.uid() and not is_household_owner(t.household_id) then
    perform fail('Only whoever set it up, or the owner, can delete it. Pause it instead.', '42501');
  end if;
  -- Bills it already created stay; only the template and its pending runs go.
  delete from recurring_bills where id = p_template;
end $$;

-- Enter the amount for a varying bill's month: creates the bill with the usual split.
create or replace function public.complete_recurring_run(p_run uuid, p_amount numeric, p_due_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r recurring_bill_runs%rowtype; t recurring_bills%rowtype; v_members uuid[]; v_bill uuid; v_method text; v_values numeric[];
begin
  select * into r from recurring_bill_runs where id = p_run for update;
  if not found then perform fail('That bill isn’t waiting any more.', 'P0002'); end if;
  perform require_member(r.household_id);
  if r.status <> 'awaiting' then perform fail('That month’s bill has already been dealt with.'); end if;
  select * into t from recurring_bills where id = r.recurring_bill_id;
  select coalesce(array_agg(m order by ord), '{}') into v_members
    from unnest(t.members) with ordinality u(m, ord)
   where exists (select 1 from household_members hm where hm.id = u.m and hm.household_id = t.household_id and hm.status = 'active');
  if cardinality(v_members) = 0 then perform fail('Nobody in this bill’s split lives here any more. Edit the repeating bill first.'); end if;
  -- If people left a percentage/custom split, fall back to an equal split among those still here.
  v_method := case when t.split_method <> 'equal' and cardinality(v_members) <> cardinality(t.members) then 'equal' else t.split_method end;
  v_values := case when v_method = 'equal' then null when v_method = 'custom' and p_amount is distinct from t.amount then null else t.split_values end;
  if v_method = 'custom' and v_values is null then v_method := 'equal'; end if;
  v_bill := create_bill(r.household_id, t.category_id, t.title || ' ' || to_char(r.period_month, 'FMMonth YYYY'), p_amount, v_method, v_members, v_values,
                        t.provider, coalesce(p_due_date, make_date(extract(year from r.period_month)::int, extract(month from r.period_month)::int, t.due_day)),
                        r.period_month, (r.period_month + interval '1 month' - interval '1 day')::date, t.notes,
                        null, null, null, null, 'recurring:' || t.id || ':' || to_char(r.period_month, 'YYYY-MM'));
  update recurring_bill_runs set status = 'created', bill_id = v_bill, note = null where id = p_run;
  return v_bill;
end $$;

create or replace function public.skip_recurring_run(p_run uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r recurring_bill_runs%rowtype;
begin
  select * into r from recurring_bill_runs where id = p_run for update;
  if not found then perform fail('That bill isn’t waiting any more.', 'P0002'); end if;
  perform require_member(r.household_id);
  if r.status <> 'awaiting' then perform fail('That month’s bill has already been dealt with.'); end if;
  update recurring_bill_runs set status = 'skipped', note = left(nullif(trim(p_note), ''), 300) where id = p_run;
end $$;

-- ---------- view ----------------------------------------------------------

create view public.v_recurring_bills with (security_invoker = true) as
select t.*, c.name as category_name, c.color as category_color,
       (select count(*) from recurring_bill_runs r where r.recurring_bill_id = t.id and r.status = 'awaiting')::int as awaiting_count,
       (select max(period_month) from recurring_bill_runs r where r.recurring_bill_id = t.id and r.status = 'created') as last_created_month
from public.recurring_bills t join public.bill_categories c on c.id = t.category_id;
-- Supabase's default privileges grant everything on new relations; a view is read-only.
revoke all on public.v_recurring_bills from anon, authenticated, public;
grant select on public.v_recurring_bills to authenticated;

-- ---------- grants (this migration's functions only) ---------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('kl_today', 'validate_recurring', 'run_recurring_bill', 'sync_household_at', 'sync_household',
      'create_recurring_bill', 'update_recurring_bill', 'set_recurring_active', 'delete_recurring_bill', 'complete_recurring_run', 'skip_recurring_run')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.sync_household(uuid),
  public.create_recurring_bill(uuid, uuid, text, text, uuid[], numeric[], numeric, text, int, date, text),
  public.update_recurring_bill(uuid, uuid, text, text, uuid[], numeric[], numeric, text, int, text),
  public.set_recurring_active(uuid, boolean),
  public.delete_recurring_bill(uuid),
  public.complete_recurring_run(uuid, numeric, date),
  public.skip_recurring_run(uuid, text)
to authenticated;
