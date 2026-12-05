-- =====================================================================
-- HomeBase · 0004 · Finance views
-- Balances are always derived from ledger rows — nothing is stored.
-- All views run with security_invoker so RLS on the base tables applies.
-- =====================================================================

-- Each obligation with what has been paid against it.
create view public.v_obligations with (security_invoker = true) as
select o.*,
       coalesce(a.allocated, 0)::numeric(12,2) as allocated,
       case when o.reversed_at is not null then 0 else o.amount - coalesce(a.allocated, 0) end::numeric(12,2) as outstanding,
       case when o.reversed_at is not null then 'reversed'
            when o.amount - coalesce(a.allocated, 0) = 0 then 'settled'
            when coalesce(a.allocated, 0) > 0 then 'partial'
            else 'open' end as status
from public.obligations o
left join (select obligation_id, sum(amount) as allocated from public.transfer_allocations group by obligation_id) a
  on a.obligation_id = o.id;

-- Each transfer with how much of it is applied to obligations.
create view public.v_transfers with (security_invoker = true) as
select t.*,
       coalesce(a.allocated, 0)::numeric(12,2) as allocated,
       case when t.reversed_at is not null then 0 else t.amount - coalesce(a.allocated, 0) end::numeric(12,2) as unallocated
from public.money_transfers t
left join (select transfer_id, sum(amount) as allocated from public.transfer_allocations group by transfer_id) a
  on a.transfer_id = t.id;

-- Net position for every pair of members: obligations add debt, transfers remove it.
--   net(A owes B) = Σ oblig(A→B) − Σ transfers(A→B) − Σ oblig(B→A) + Σ transfers(B→A)
create view public.v_pair_balances with (security_invoker = true) as
with legs as (
  select household_id, debtor_member_id as x, creditor_member_id as y, amount as v
  from public.obligations where reversed_at is null
  union all
  select household_id, from_member_id, to_member_id, -amount
  from public.money_transfers where reversed_at is null
), signed as (
  select household_id, least(x, y) as a, greatest(x, y) as b, case when x < y then v else -v end as s
  from legs
), agg as (
  select household_id, a, b, sum(s) as net from signed group by household_id, a, b
)
select household_id,
       case when net > 0 then a else b end as debtor_member_id,
       case when net > 0 then b else a end as creditor_member_id,
       abs(net)::numeric(12,2) as amount
from agg
where net <> 0;

-- Per-member summary. net > 0: the household owes them; net < 0: they owe.
create view public.v_member_balances with (security_invoker = true) as
select m.household_id,
       m.id as member_id,
       m.status,
       coalesce((select sum(p.amount) from public.v_pair_balances p where p.creditor_member_id = m.id), 0)::numeric(12,2) as owed_to_member,
       coalesce((select sum(p.amount) from public.v_pair_balances p where p.debtor_member_id = m.id), 0)::numeric(12,2) as member_owes,
       (coalesce((select sum(p.amount) from public.v_pair_balances p where p.creditor_member_id = m.id), 0)
        - coalesce((select sum(p.amount) from public.v_pair_balances p where p.debtor_member_id = m.id), 0))::numeric(12,2) as net,
       coalesce((select sum(o.outstanding) from public.v_obligations o where o.creditor_member_id = m.id), 0)::numeric(12,2) as gross_owed_to_member,
       coalesce((select sum(o.outstanding) from public.v_obligations o where o.debtor_member_id = m.id), 0)::numeric(12,2) as gross_member_owes,
       (coalesce((select sum(b.amount) from public.bills b where b.paid_by_member_id = m.id and b.status = 'paid'), 0)
        + coalesce((select sum(e.amount) from public.shared_expenses e where e.paid_by_member_id = m.id and e.status = 'recorded'), 0)
        + coalesce((select sum(r.amount) from public.rent_payments r where r.paid_by_member_id = m.id and r.voided_at is null), 0)
       )::numeric(12,2) as paid_for_household
from public.household_members m;

-- Rent period status. Contributions are obligations to the collector;
-- the landlord payment is tracked separately. Settled = both complete.
create view public.v_rent_periods with (security_invoker = true) as
with c as (
  select rent_period_id, sum(amount) as contributions_total from public.rent_contributions group by rent_period_id
), ob as (
  select source_id as rent_period_id, sum(outstanding) as outstanding, sum(allocated) as allocated
  from public.v_obligations where source_type = 'rent' and reversed_at is null group by source_id
), own as (
  select rc.rent_period_id, rc.amount as collector_share
  from public.rent_contributions rc join public.rent_periods rp on rp.id = rc.rent_period_id and rc.member_id = rp.collector_member_id
), lp as (
  select rent_period_id, sum(amount) as landlord_paid, max(paid_on) as last_paid_on
  from public.rent_payments where voided_at is null group by rent_period_id
)
select rp.*,
       coalesce(c.contributions_total, 0)::numeric(12,2) as contributions_total,
       (coalesce(own.collector_share, 0) + coalesce(ob.allocated, 0))::numeric(12,2) as contributions_collected,
       coalesce(ob.outstanding, 0)::numeric(12,2) as contributions_outstanding,
       coalesce(lp.landlord_paid, 0)::numeric(12,2) as landlord_paid,
       (rp.total_rent - coalesce(lp.landlord_paid, 0))::numeric(12,2) as landlord_remaining,
       lp.last_paid_on,
       case
         when rp.voided_at is not null then 'void'
         when coalesce(lp.landlord_paid, 0) >= rp.total_rent and coalesce(ob.outstanding, 0) = 0 then 'settled'
         when coalesce(lp.landlord_paid, 0) >= rp.total_rent then 'landlord_paid'
         when coalesce(ob.outstanding, 0) = 0 then 'collected'
         when coalesce(ob.allocated, 0) > 0 or coalesce(lp.landlord_paid, 0) > 0 then 'collecting'
         else 'open'
       end as status
from public.rent_periods rp
left join c on c.rent_period_id = rp.id
left join ob on ob.rent_period_id = rp.id
left join own on own.rent_period_id = rp.id
left join lp on lp.rent_period_id = rp.id;

-- Per-member rent status within a period.
create view public.v_rent_contributions with (security_invoker = true) as
select rc.*,
       rp.collector_member_id,
       (rc.member_id = rp.collector_member_id) as is_collector,
       o.id as obligation_id,
       case when rc.member_id = rp.collector_member_id then rc.amount else coalesce(o.allocated, 0) end::numeric(12,2) as paid,
       case when rc.member_id = rp.collector_member_id then 0 else coalesce(o.outstanding, 0) end::numeric(12,2) as outstanding
from public.rent_contributions rc
join public.rent_periods rp on rp.id = rc.rent_period_id
left join public.v_obligations o on o.source_type = 'rent' and o.split_id = rc.id and o.reversed_at is null;

-- Bills with category and repayment progress towards the payer.
create view public.v_bills with (security_invoker = true) as
select b.*,
       c.name as category_name, c.icon as category_icon, c.color as category_color,
       coalesce(o.owed, 0)::numeric(12,2) as owed_to_payer,
       coalesce(o.outstanding, 0)::numeric(12,2) as outstanding_to_payer
from public.bills b
join public.bill_categories c on c.id = b.category_id
left join (
  select source_id, sum(amount) as owed, sum(outstanding) as outstanding
  from public.v_obligations where source_type = 'bill' and reversed_at is null group by source_id
) o on o.source_id = b.id;

create view public.v_expenses with (security_invoker = true) as
select e.*,
       c.name as category_name, c.icon as category_icon, c.color as category_color,
       coalesce(o.owed, 0)::numeric(12,2) as owed_to_payer,
       coalesce(o.outstanding, 0)::numeric(12,2) as outstanding_to_payer
from public.shared_expenses e
join public.expense_categories c on c.id = e.category_id
left join (
  select source_id, sum(amount) as owed, sum(outstanding) as outstanding
  from public.v_obligations where source_type = 'expense' and reversed_at is null group by source_id
) o on o.source_id = e.id;

-- Household spending by month. Only bills, expenses and rent count —
-- transfers and adjustments are never spending.
create view public.v_monthly_spending with (security_invoker = true) as
select household_id, date_trunc('month', coalesce(paid_on, due_date, created_at::date))::date as month, 'bill' as kind, amount
from public.bills where status <> 'void'
union all
select household_id, date_trunc('month', spent_on)::date, 'expense', amount from public.shared_expenses where status = 'recorded'
union all
select household_id, period_month, 'rent', total_rent from public.rent_periods where voided_at is null;

grant select on public.v_obligations, public.v_transfers, public.v_pair_balances, public.v_member_balances,
  public.v_rent_periods, public.v_rent_contributions, public.v_bills, public.v_expenses, public.v_monthly_spending to authenticated;
