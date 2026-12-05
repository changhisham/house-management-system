-- =====================================================================
-- HomeBase · 0005 · Ledger views & reporting functions
-- Views use security_invoker so the caller's RLS applies.
-- Balances are always derived from immutable ledger rows.
--
-- Reporting vocabulary (kept strictly separate, never summed together):
--   house costs   = bills (non-void) + recorded expenses
--   allocated     = finalized bill allocation lines (+ line adjustments)
--   owner share   = explicit owner remainder on finalized allocations
--   collected     = cash in from occupants (payments net of reversals)
--   refunds       = cash returned to occupants from credit
-- Collections are NOT income in expense reports; they reimburse costs.
-- =====================================================================

create view public.v_receivables with (security_invoker = true) as
select
  l.id                         as receivable_id,
  'bill_line'::text            as kind,
  b.property_id,
  l.occupant_id,
  b.id                         as bill_id,
  l.id                         as allocation_line_id,
  null::uuid                   as adjustment_id,
  b.title                      as description,
  bc.name                      as category_name,
  bc.color                     as category_color,
  b.due_date,
  b.period_start,
  b.period_end,
  l.amount                     as original_amount,
  coalesce(adj.total, 0)       as adjustments_total,
  coalesce(pa.total, 0) - coalesce(cr.total, 0) as paid_total,
  l.amount + coalesce(adj.total, 0) - coalesce(pa.total, 0) + coalesce(cr.total, 0) as outstanding
from public.bill_allocation_lines l
join public.bill_allocations a on a.id = l.allocation_id and a.status = 'finalized'
join public.bills b on b.id = a.bill_id
join public.bill_categories bc on bc.id = b.bill_category_id
left join lateral (select sum(x.amount) total from public.financial_adjustments x where x.allocation_line_id = l.id) adj on true
left join lateral (select sum(x.amount) total from public.payment_allocations x where x.allocation_line_id = l.id) pa on true
left join lateral (select sum(x.amount) total from public.credit_balances x where x.allocation_line_id = l.id and x.entry_type = 'applied') cr on true
union all
select
  fa.id, 'charge', fa.property_id, fa.occupant_id, null, null, fa.id,
  coalesce(fa.description, 'Charge'), 'Charge', '#f59e0b',
  coalesce(fa.due_date, fa.created_at::date), null, null,
  fa.amount, 0,
  coalesce(pa.total, 0) - coalesce(cr.total, 0),
  fa.amount - coalesce(pa.total, 0) + coalesce(cr.total, 0)
from public.financial_adjustments fa
left join lateral (select sum(x.amount) total from public.payment_allocations x where x.adjustment_id = fa.id) pa on true
left join lateral (select sum(x.amount) total from public.credit_balances x where x.adjustment_id = fa.id and x.entry_type = 'applied') cr on true
where fa.allocation_line_id is null;

create view public.v_occupant_balances with (security_invoker = true) as
select
  o.id as occupant_id,
  o.property_id,
  o.full_name,
  o.status,
  coalesce(r.charged, 0)     as total_charged,
  coalesce(r.paid, 0)        as total_paid,
  coalesce(r.outstanding, 0) as outstanding,
  coalesce(r.overdue, 0)     as overdue,
  coalesce(c.credit, 0)      as credit_balance,
  coalesce(r.outstanding, 0) - coalesce(c.credit, 0) as net_balance
from public.occupants o
left join lateral (
  select sum(v.original_amount + v.adjustments_total) charged,
         sum(v.paid_total) paid,
         sum(v.outstanding) outstanding,
         sum(v.outstanding) filter (where v.due_date < current_date) overdue
  from public.v_receivables v where v.occupant_id = o.id
) r on true
left join lateral (select sum(amount) credit from public.credit_balances cb where cb.occupant_id = o.id) c on true;

create view public.v_bill_summary with (security_invoker = true) as
select
  b.*,
  bc.name  as category_name,
  bc.code  as category_code,
  bc.color as category_color,
  bc.icon  as category_icon,
  fa.id    as finalized_allocation_id,
  da.id    as draft_allocation_id,
  case when fa.id is not null then 'finalized' when da.id is not null then 'draft' else 'none' end as allocation_status,
  coalesce(fa.owner_remainder, 0) as owner_remainder,
  coalesce(rv.allocated, 0)       as allocated_total,
  coalesce(rv.collected, 0)       as collected_total,
  coalesce(rv.outstanding, 0)     as outstanding_total,
  case
    when b.status = 'void' then 'void'
    when fa.id is null then 'unallocated'
    when coalesce(rv.outstanding, 0) <= 0 then 'paid'
    when coalesce(rv.collected, 0) > 0 then 'partial'
    else 'unpaid'
  end as collection_status
from public.bills b
join public.bill_categories bc on bc.id = b.bill_category_id
left join public.bill_allocations fa on fa.bill_id = b.id and fa.status = 'finalized'
left join public.bill_allocations da on da.bill_id = b.id and da.status = 'draft'
left join lateral (
  select sum(v.original_amount + v.adjustments_total) allocated,
         sum(v.paid_total) collected,
         sum(v.outstanding) outstanding
  from public.v_receivables v where v.bill_id = b.id
) rv on true;

create view public.v_room_occupancy with (security_invoker = true) as
select
  r.*,
  coalesce(cur.cnt, 0) as current_occupants,
  cur.names            as current_occupant_names,
  case
    when r.status = 'inactive' then 'inactive'
    when r.status = 'maintenance' then 'maintenance'
    when coalesce(cur.cnt, 0) = 0 then 'vacant'
    when cur.cnt < r.max_occupants then 'partial'
    else 'occupied'
  end as occupancy_status
from public.rooms r
left join lateral (
  select count(*) cnt, string_agg(oc.full_name, ', ' order by oc.full_name) names
  from public.occupancies o join public.occupants oc on oc.id = o.occupant_id
  where o.room_id = r.id and o.start_date <= current_date and (o.end_date is null or o.end_date >= current_date)
) cur on true;

create view public.v_maintenance_summary with (security_invoker = true) as
select
  m.*,
  r.name  as room_name,
  c.name  as contractor_name,
  a.name  as asset_name,
  coalesce(e.actual_cost, 0) as actual_cost,
  coalesce(e.expense_count, 0) as expense_count
from public.maintenance_requests m
left join public.rooms r on r.id = m.room_id
left join public.contractors c on c.id = m.contractor_id
left join public.assets a on a.id = m.asset_id
left join lateral (
  select sum(x.amount) actual_cost, count(*) expense_count from public.expenses x
  where x.maintenance_request_id = m.id and x.status = 'recorded'
) e on true;

create view public.v_payment_summary with (security_invoker = true) as
select
  p.*,
  o.full_name as occupant_name,
  pm.name     as payment_method_name,
  coalesce(pa.total, 0) as allocated_total,
  coalesce(cb.total, 0) as credit_total,
  exists (select 1 from public.payments r where r.reverses_payment_id = p.id) as is_reversed
from public.payments p
join public.occupants o on o.id = p.occupant_id
join public.payment_methods pm on pm.code = p.payment_method
left join lateral (select sum(x.amount) total from public.payment_allocations x where x.payment_id = p.id) pa on true
left join lateral (select sum(x.amount) total from public.credit_balances x where x.payment_id = p.id) cb on true;

-- ---------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------
create or replace function public.report_monthly_financials(p_property_id uuid, p_from date, p_to date)
returns table (
  month date,
  bill_costs numeric,
  expense_costs numeric,
  house_costs numeric,
  allocated numeric,
  owner_share numeric,
  collected numeric,
  refunds numeric
)
language sql stable security invoker set search_path = '' as $$
  with months as (
    select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date as m
  ),
  b as (
    select date_trunc('month', bl.period_end)::date m, sum(bl.amount) total
    from public.bills bl
    where bl.property_id = p_property_id and bl.status <> 'void'
      and bl.period_end between p_from and p_to
    group by 1
  ),
  e as (
    select date_trunc('month', x.expense_date)::date m, sum(x.amount) total
    from public.expenses x
    where x.property_id = p_property_id and x.status = 'recorded' and x.expense_date between p_from and p_to
    group by 1
  ),
  al as (
    select date_trunc('month', bl.period_end)::date m,
           sum(fa.owner_remainder) owner_share,
           sum((select coalesce(sum(l.amount), 0) from public.bill_allocation_lines l where l.allocation_id = fa.id)) allocated
    from public.bills bl join public.bill_allocations fa on fa.bill_id = bl.id and fa.status = 'finalized'
    where bl.property_id = p_property_id and bl.period_end between p_from and p_to
    group by 1
  ),
  c as (
    select date_trunc('month', p.paid_at)::date m,
           sum(p.amount) filter (where p.kind in ('payment','reversal')) collected,
           -sum(p.amount) filter (where p.kind = 'refund') refunds
    from public.payments p
    where p.property_id = p_property_id and p.paid_at between p_from and p_to
    group by 1
  )
  select months.m,
         coalesce(b.total, 0), coalesce(e.total, 0), coalesce(b.total, 0) + coalesce(e.total, 0),
         coalesce(al.allocated, 0), coalesce(al.owner_share, 0),
         coalesce(c.collected, 0), coalesce(c.refunds, 0)
  from months
  left join b on b.m = months.m
  left join e on e.m = months.m
  left join al on al.m = months.m
  left join c on c.m = months.m
  order by months.m;
$$;

create or replace function public.report_cost_breakdown(p_property_id uuid, p_from date, p_to date)
returns table (source text, category text, color text, total numeric, item_count bigint)
language sql stable security invoker set search_path = '' as $$
  select 'bill', bc.name, bc.color, sum(b.amount), count(*)
  from public.bills b join public.bill_categories bc on bc.id = b.bill_category_id
  where b.property_id = p_property_id and b.status <> 'void' and b.period_end between p_from and p_to
  group by bc.name, bc.color
  union all
  select 'expense', ec.name, ec.color, sum(e.amount), count(*)
  from public.expenses e join public.expense_categories ec on ec.id = e.expense_category_id
  where e.property_id = p_property_id and e.status = 'recorded' and e.expense_date between p_from and p_to
  group by ec.name, ec.color
  order by 4 desc;
$$;

-- Occupancy rate per month: occupied room-days / available room-days
create or replace function public.report_occupancy(p_property_id uuid, p_from date, p_to date)
returns table (month date, room_days numeric, occupied_days numeric, occupancy_rate numeric)
language sql stable security invoker set search_path = '' as $$
  with months as (
    select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date m
  ),
  bounds as (
    select m, m as s, (m + interval '1 month' - interval '1 day')::date as e from months
  ),
  rooms as (
    select r.id, r.max_occupants from public.rooms r where r.property_id = p_property_id and r.status <> 'inactive'
  )
  select bd.m,
         (select coalesce(sum(rm.max_occupants), 0) from rooms rm) * (bd.e - bd.s + 1)::numeric,
         coalesce((
           select sum(greatest(0, least(coalesce(o.end_date, bd.e), bd.e) - greatest(o.start_date, bd.s) + 1))
           from public.occupancies o
           where o.property_id = p_property_id and o.start_date <= bd.e and (o.end_date is null or o.end_date >= bd.s)
         ), 0)::numeric,
         case when (select coalesce(sum(rm.max_occupants), 0) from rooms rm) = 0 then 0
              else round(100.0 * coalesce((
                select sum(greatest(0, least(coalesce(o.end_date, bd.e), bd.e) - greatest(o.start_date, bd.s) + 1))
                from public.occupancies o
                where o.property_id = p_property_id and o.start_date <= bd.e and (o.end_date is null or o.end_date >= bd.s)
              ), 0) / ((select sum(rm.max_occupants) from rooms rm) * (bd.e - bd.s + 1)), 1) end
  from bounds bd order by bd.m;
$$;

grant select on public.v_receivables, public.v_occupant_balances, public.v_bill_summary,
  public.v_room_occupancy, public.v_maintenance_summary, public.v_payment_summary to authenticated;
revoke all on public.v_receivables, public.v_occupant_balances, public.v_bill_summary,
  public.v_room_occupancy, public.v_maintenance_summary, public.v_payment_summary from anon;
