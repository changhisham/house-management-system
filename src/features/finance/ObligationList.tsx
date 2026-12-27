/** Who owes what for one bill / expense / rent month, with live repayment status. */
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { MemberAvatar, Money, StatusBadge } from '@/components/common/display'
import { EmptyState, LoadingState } from '@/components/common/states'
import { WhatsAppReminder } from '@/features/reminders/WhatsAppReminder'
import { useHousehold } from '@/hooks/useHousehold'
import { formatMoney, toCents } from '@/lib/money'
import type { Obligation } from '@/lib/types'

export function ObligationList({ obligations, isLoading, emptyText, onPay }: { obligations: Obligation[] | undefined; isLoading?: boolean; emptyText: string; onPay?: (o: Obligation) => void }) {
  const { memberName, member, me } = useHousehold()
  if (isLoading) return <LoadingState rows={2} />
  const list = (obligations ?? []).filter((o) => !o.reversed_at)
  if (!list.length) return <EmptyState title={emptyText} className="py-6" />
  return (
    <ul className="divide-y rounded-xl border">
      {list.map((o) => {
        const d = member(o.debtor_member_id)
        const out = toCents(o.outstanding)
        const canPay = onPay && out > 0 && (me?.id === o.debtor_member_id || me?.id === o.creditor_member_id || me?.role === 'owner')
        return (
          <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
            <MemberAvatar name={memberName(o.debtor_member_id)} color={d?.color} size="sm" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="flex items-center gap-1.5">
                <span className="font-medium">{memberName(o.debtor_member_id)}</span>
                <ArrowRight className="size-3.5 text-muted-foreground" />
                <span>{memberName(o.creditor_member_id)}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Share <Money value={o.amount} /> · repaid <Money value={o.allocated} />
              </p>
            </div>
            <div className="text-right">
              <StatusBadge status={o.status} label={o.status === 'open' ? 'Owing' : undefined} />
              {out > 0 && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <Money cents={out} /> left
                </p>
              )}
            </div>
            {canPay && (
              <>
                <WhatsAppReminder memberId={o.debtor_member_id} text={`you owe ${memberName(o.creditor_member_id)} ${formatMoney(out)} for “${o.description}”.`} />
                <Button size="sm" variant="outline" onClick={() => onPay!(o)}>
                  Record repayment
                </Button>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function BalanceLink({ children }: { children: React.ReactNode }) {
  return (
    <Link to="/balances" className="text-primary hover:underline">
      {children}
    </Link>
  )
}
