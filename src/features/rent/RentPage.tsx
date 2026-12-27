import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Home, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { PageHeader } from '@/components/common/PageHeader'
import { Money, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { RentPeriod } from '@/lib/types'
import { useRentPeriods } from '@/features/finance/api'
import { RentForm } from './RentForm'

export const RENT_STATUS_LABEL: Record<string, string> = {
  open: 'Collecting',
  collecting: 'Collecting',
  collected: 'Ready to pay landlord',
  landlord_paid: 'Landlord paid, shares owing',
  settled: 'Settled',
  void: 'Void',
}

export function monthLabel(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })
}

export function RentProgress({ p }: { p: RentPeriod }) {
  const total = toCents(p.total_rent)
  const collected = toCents(p.contributions_collected)
  const paid = toCents(p.landlord_paid)
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <div className="mb-1 flex justify-between text-xs">
          <span className="text-muted-foreground">Contributions in</span>
          <span className="tabular"><Money cents={collected} /> of <Money cents={total} /></span>
        </div>
        <Progress value={total ? (collected / total) * 100 : 0} />
      </div>
      <div>
        <div className="mb-1 flex justify-between text-xs">
          <span className="text-muted-foreground">Paid to landlord</span>
          <span className="tabular"><Money cents={paid} /> of <Money cents={total} /></span>
        </div>
        <Progress value={total ? (paid / total) * 100 : 0} />
      </div>
    </div>
  )
}

export default function RentPage() {
  const periods = useRentPeriods()
  const { memberName } = useHousehold()
  const navigate = useNavigate()
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const list = periods.data ?? []

  return (
    <>
      <PageHeader
        title="Rent"
        description="What each of you puts in every month, and what actually went to the landlord."
        actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Set up month</Button>}
      />
      {periods.isLoading ? (
        <LoadingState rows={4} />
      ) : periods.error ? (
        <ErrorState error={periods.error} onRetry={() => periods.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={Home} title="No rent months yet" description="Set up this month’s rent: the total, who pays the landlord, and how much each of you puts in." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Set up month</Button>} />
      ) : (
        <ol className="rows border-t">
          {list.map((p) => (
            <li key={p.id} className={p.status === 'void' ? 'opacity-60' : undefined}>
              <Link to={`/rent/${p.id}`} className="grid gap-x-8 gap-y-3 rounded-lg px-3 py-5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 md:grid-cols-[13rem_minmax(0,1fr)_11rem] md:items-center">
                <div>
                  <h2 className="title text-lg leading-tight">{monthLabel(p.period_month)}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{memberName(p.collector_member_id)} pays the landlord by {formatDate(p.due_date, 'd MMM')}</p>
                </div>
                {p.status !== 'void' ? <RentProgress p={p} /> : <span className="hidden md:block" />}
                <div className="flex items-center justify-between gap-2 md:flex-col md:items-end">
                  <Money value={p.total_rent} className="text-base font-semibold" />
                  <StatusBadge status={p.status} label={RENT_STATUS_LABEL[p.status]} />
                </div>
              </Link>
            </li>
          ))}
        </ol>
      )}
      <RentForm open={open} onOpenChange={setOpen} periods={list} onSaved={(id) => navigate(`/rent/${id}`)} />
    </>
  )
}
