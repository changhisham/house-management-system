import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building, Home, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
  landlord_paid: 'Landlord paid · shares owing',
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
          <span className="tabular"><Money cents={collected} /> / <Money cents={total} /></span>
        </div>
        <Progress value={total ? (collected / total) * 100 : 0} />
      </div>
      <div>
        <div className="mb-1 flex justify-between text-xs">
          <span className="text-muted-foreground">Paid to landlord</span>
          <span className="tabular"><Money cents={paid} /> / <Money cents={total} /></span>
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
        description="Everyone’s monthly contribution, and the actual payment to the landlord — tracked separately."
        actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Set up month</Button>}
      />
      {periods.isLoading ? (
        <LoadingState rows={4} />
      ) : periods.error ? (
        <ErrorState error={periods.error} onRetry={() => periods.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={Home} title="No rent months yet" description="Set up this month’s rent: the total, who pays the landlord, and how much each of you puts in." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Set up month</Button>} />
      ) : (
        <div className="grid gap-3">
          {list.map((p) => (
            <Card
              key={p.id}
              role="button"
              tabIndex={0}
              onClick={() => navigate(`/rent/${p.id}`)}
              onKeyDown={(e) => e.key === 'Enter' && navigate(`/rent/${p.id}`)}
              className={`cursor-pointer gap-4 p-4 transition-colors hover:border-primary/40 sm:p-5 ${p.status === 'void' ? 'opacity-55' : ''}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-semibold">{monthLabel(p.period_month)}</p>
                  <p className="text-xs text-muted-foreground">
                    Due {formatDate(p.due_date)} · <Building className="inline size-3" /> {memberName(p.collector_member_id)} pays the landlord
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Money value={p.total_rent} className="text-lg font-semibold" />
                  <StatusBadge status={p.status} label={RENT_STATUS_LABEL[p.status]} />
                </div>
              </div>
              {p.status !== 'void' && <RentProgress p={p} />}
            </Card>
          ))}
        </div>
      )}
      <RentForm open={open} onOpenChange={setOpen} periods={list} onSaved={(id) => navigate(`/rent/${id}`)} />
    </>
  )
}
