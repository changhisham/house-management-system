/**
 * Report aggregation, kept pure so it can be unit-tested. Inputs come from
 * v_cost_lines / v_member_costs (costs only) and v_transfers (repayments,
 * reported separately and never added to spending).
 */
import { monthsAgoISO, parseDate, startOfMonthISO } from './dates'
import { toCents, type Cents } from './money'
import type { Bill, Chore, CostLine, MemberCost, Transfer } from './types'

export interface Range {
  start: string
  end: string
}

const inRange = (d: string | null | undefined, r: Range) => Boolean(d) && d!.slice(0, 10) >= r.start && d!.slice(0, 10) <= r.end

/** First day of every month touched by the range, oldest first. */
export function monthsBetween(r: Range): string[] {
  const out: string[] = []
  let y = Number(r.start.slice(0, 4))
  let m = Number(r.start.slice(5, 7))
  const endKey = r.end.slice(0, 7)
  for (let i = 0; i < 240; i++) {
    const key = `${y}-${String(m).padStart(2, '0')}`
    out.push(`${key}-01`)
    if (key >= endKey) break
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

export interface CostSummary {
  totalCents: Cents
  byKind: Record<CostLine['kind'], Cents>
  byMonth: Array<{ month: string; rent: Cents; bill: Cents; expense: Cents; total: Cents }>
  byCategory: Array<{ label: string; color: string; cents: Cents; count: number }>
  lines: CostLine[]
}

export function summarizeCosts(all: CostLine[], r: Range): CostSummary {
  const lines = all.filter((l) => inRange(l.spent_on, r))
  const byKind = { rent: 0, bill: 0, expense: 0 }
  const months = new Map(monthsBetween(r).map((m) => [m, { month: m, rent: 0, bill: 0, expense: 0, total: 0 }]))
  const cats = new Map<string, { label: string; color: string; cents: number; count: number }>()
  for (const l of lines) {
    const c = toCents(l.amount)
    byKind[l.kind] += c
    const mk = `${l.spent_on.slice(0, 7)}-01`
    const mo = months.get(mk)
    if (mo) {
      mo[l.kind] += c
      mo.total += c
    }
    const key = `${l.kind === 'rent' ? 'rent' : 'cat'}:${l.category_name}`
    const cat = cats.get(key) ?? { label: l.category_name, color: l.category_color, cents: 0, count: 0 }
    cat.cents += c
    cat.count += 1
    cats.set(key, cat)
  }
  return {
    totalCents: byKind.rent + byKind.bill + byKind.expense,
    byKind,
    byMonth: [...months.values()],
    byCategory: [...cats.values()].sort((a, b) => b.cents - a.cents),
    lines,
  }
}

export interface MemberSummary {
  memberId: string
  shareCents: Cents
  paidCents: Cents
  /** Paid upfront minus own share: positive = covered others, settled through repayments. */
  diffCents: Cents
}

export function summarizeMembers(all: MemberCost[], memberIds: string[], r: Range): MemberSummary[] {
  const map = new Map(memberIds.map((id) => [id, { memberId: id, shareCents: 0, paidCents: 0, diffCents: 0 }]))
  for (const row of all) {
    if (!inRange(row.spent_on, r)) continue
    const m = map.get(row.member_id) ?? { memberId: row.member_id, shareCents: 0, paidCents: 0, diffCents: 0 }
    m.shareCents += toCents(row.share)
    m.paidCents += toCents(row.paid)
    map.set(row.member_id, m)
  }
  return [...map.values()].map((m) => ({ ...m, diffCents: m.paidCents - m.shareCents }))
}

/**
 * First day of the month housemates pay a bill. Due before its billing period is over (parking): paid in advance,
 * in the month it's due. Otherwise (electricity): the month after its period ends, or after it's due or was added.
 */
export function payMonth(b: Pick<Bill, 'billing_end' | 'due_date' | 'created_at'>): string {
  if (b.billing_end && b.due_date && b.due_date <= b.billing_end) return startOfMonthISO(parseDate(b.due_date)!)
  return monthsAgoISO(-1, parseDate(b.billing_end ?? b.due_date ?? b.created_at)!)
}

export interface MonthShare {
  memberId: string
  rentCents: Cents
  /** Share of each bill, by bill id. */
  bills: Record<string, Cents>
  totalCents: Cents
}

/** Rent and bill shares per person. Someone who has left still shows if they have a share. */
export function monthShares(costs: MemberCost[], memberIds: string[]): MonthShare[] {
  const empty = (memberId: string): MonthShare => ({ memberId, rentCents: 0, bills: {}, totalCents: 0 })
  const map = new Map(memberIds.map((id) => [id, empty(id)]))
  for (const c of costs) {
    const share = toCents(c.share)
    if (!share || c.kind === 'expense') continue
    const m = map.get(c.member_id) ?? empty(c.member_id)
    if (c.kind === 'rent') m.rentCents += share
    else m.bills[c.source_id] = (m.bills[c.source_id] ?? 0) + share
    m.totalCents += share
    map.set(c.member_id, m)
  }
  return [...map.values()]
}

export interface TransferSummary {
  rows: Transfer[]
  totalCents: Cents
  byPair: Array<{ from: string; to: string; cents: Cents; count: number }>
  byMonth: Array<{ month: string; cents: Cents }>
}

/** Real money handed between housemates. Net-offs (bookkeeping) and reversed entries are left out. */
export function summarizeTransfers(all: Transfer[], r: Range): TransferSummary {
  const rows = all.filter((t) => t.method !== 'offset' && !t.reversed_at && inRange(t.transferred_on, r)).sort((a, b) => b.transferred_on.localeCompare(a.transferred_on))
  const pairs = new Map<string, { from: string; to: string; cents: number; count: number }>()
  const months = new Map(monthsBetween(r).map((m) => [m, { month: m, cents: 0 }]))
  let total = 0
  for (const t of rows) {
    const c = toCents(t.amount)
    total += c
    const key = `${t.from_member_id}>${t.to_member_id}`
    const p = pairs.get(key) ?? { from: t.from_member_id, to: t.to_member_id, cents: 0, count: 0 }
    p.cents += c
    p.count += 1
    pairs.set(key, p)
    const mo = months.get(`${t.transferred_on.slice(0, 7)}-01`)
    if (mo) mo.cents += c
  }
  return { rows, totalCents: total, byPair: [...pairs.values()].sort((a, b) => b.cents - a.cents), byMonth: [...months.values()] }
}

export interface ChoreMemberStats {
  memberId: string
  done: number
  onTime: number
  late: number
  covered: number
  skipped: number
  overdueNow: number
}

export interface ChoreSummary {
  members: ChoreMemberStats[]
  byArea: Array<{ category: Chore['category']; done: number }>
  totalDone: number
  onTimeRate: number | null
}

/**
 * Done = completed in the range. On time = completed on or before its due date.
 * Covered = did someone else's rotation turn. Skipped = their turn, skipped,
 * due in the range. Overdue now = open and past due today (range-independent).
 */
export function summarizeChores(chores: Chore[], memberIds: string[], r: Range, today: string): ChoreSummary {
  const stats = new Map(memberIds.map((id) => [id, { memberId: id, done: 0, onTime: 0, late: 0, covered: 0, skipped: 0, overdueNow: 0 }]))
  const areas = new Map<Chore['category'], number>()
  let withDue = 0
  let onTimeAll = 0
  let doneAll = 0
  for (const c of chores) {
    if (c.status === 'done' && c.completed_by_member_id && inRange(c.completed_at, r)) {
      const s = stats.get(c.completed_by_member_id)
      areas.set(c.category, (areas.get(c.category) ?? 0) + 1)
      doneAll += 1
      if (s) {
        s.done += 1
        if (c.rotation_member_id && c.rotation_member_id !== c.completed_by_member_id) s.covered += 1
      }
      if (c.due_date) {
        withDue += 1
        const ok = c.completed_at!.slice(0, 10) <= c.due_date
        if (ok) onTimeAll += 1
        if (s) {
          if (ok) s.onTime += 1
          else s.late += 1
        }
      }
    }
    const owner = c.rotation_member_id ?? c.assigned_member_id
    if (c.status === 'skipped' && owner && inRange(c.due_date, r)) {
      const s = stats.get(owner)
      if (s) s.skipped += 1
    }
    if ((c.status === 'todo' || c.status === 'in_progress') && c.assigned_member_id && c.due_date && c.due_date < today) {
      const s = stats.get(c.assigned_member_id)
      if (s) s.overdueNow += 1
    }
  }
  const members = [...stats.values()]
  return {
    members,
    byArea: [...areas.entries()].map(([category, done]) => ({ category, done })).sort((a, b) => b.done - a.done),
    totalDone: doneAll,
    onTimeRate: withDue ? Math.round((onTimeAll / withDue) * 100) : null,
  }
}
