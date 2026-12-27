import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns'

/** Today's date as YYYY-MM-DD in the user's local calendar. */
export function todayISO(): string {
  return toISODate(new Date())
}

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const d = value.length === 10 ? parseISO(`${value}T00:00:00`) : parseISO(value)
  return isValid(d) ? d : null
}

export function formatDate(value: string | null | undefined, pattern = 'dd MMM yyyy'): string {
  const d = parseDate(value)
  return d ? format(d, pattern) : '—'
}

export function formatDateTime(value: string | null | undefined): string {
  return formatDate(value, 'dd MMM yyyy, HH:mm')
}

export function formatRelative(value: string | null | undefined): string {
  const d = parseDate(value)
  return d ? `${formatDistanceToNowStrict(d)} ago` : '—'
}

export function formatPeriod(start: string, end: string): string {
  const s = parseDate(start)
  const e = parseDate(end)
  if (!s || !e) return '—'
  if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth() && s.getDate() === 1) {
    const last = new Date(e.getFullYear(), e.getMonth() + 1, 0).getDate()
    if (e.getDate() === last) return format(s, 'MMM yyyy')
  }
  return `${format(s, 'dd MMM')} – ${format(e, 'dd MMM yyyy')}`
}

export function daysUntil(value: string | null | undefined): number | null {
  const d = parseDate(value)
  if (!d) return null
  const t = parseDate(todayISO())!
  return Math.round((d.getTime() - t.getTime()) / 86_400_000)
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseDate(iso)!
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

/** Every day from `first` to `last` that falls inside the range `from`..`to` (all inclusive). */
export function daysInRange(first: string, last: string, from: string, to: string): string[] {
  const out: string[] = []
  for (let d = first > from ? first : from; d <= last && d <= to; d = addDaysISO(d, 1)) out.push(d)
  return out
}

export function startOfMonthISO(d = new Date()): string {
  return toISODate(new Date(d.getFullYear(), d.getMonth(), 1))
}

export function endOfMonthISO(d = new Date()): string {
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0))
}

export function monthsAgoISO(n: number, d = new Date()): string {
  return toISODate(new Date(d.getFullYear(), d.getMonth() - n, 1))
}
