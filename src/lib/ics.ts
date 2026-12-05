/**
 * Minimal iCalendar (RFC 5545) export so housemates can put house events,
 * chores and due dates into their phone calendar, with alarms that work
 * even when HomeBase is closed.
 */

export interface IcsItem {
  uid: string
  title: string
  description?: string | null
  location?: string | null
  /** All-day items use YYYY-MM-DD; timed items use an ISO timestamp. */
  start: string
  end?: string
  allDay: boolean
  rrule?: string | null
  /** Minutes before the start; negative means after it (e.g. 9am on an all-day item = -540). */
  alarmMinutesBefore?: number | null
}

const pad = (n: number) => String(n).padStart(2, '0')

function utcStamp(d: Date) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

const dateValue = (iso: string) => iso.slice(0, 10).replaceAll('-', '')

function nextDay(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function escapeText(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
}

/** Fold lines longer than 75 octets, as the spec requires. */
function fold(line: string) {
  const out: string[] = []
  let rest = line
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 74
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 74) cut--
    out.push(rest.slice(0, cut))
    rest = ` ${rest.slice(cut)}`
  }
  out.push(rest)
  return out.join('\r\n')
}

export function buildIcs(items: IcsItem[], calendarName = 'HomeBase'): string {
  const now = utcStamp(new Date())
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HomeBase//Housemates//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escapeText(calendarName)}`]
  for (const it of items) {
    lines.push('BEGIN:VEVENT', `UID:${it.uid}@homebase`, `DTSTAMP:${now}`, `SUMMARY:${escapeText(it.title)}`)
    if (it.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${dateValue(it.start)}`, `DTEND;VALUE=DATE:${dateValue(nextDay(it.end ?? it.start))}`)
    } else {
      lines.push(`DTSTART:${utcStamp(new Date(it.start))}`, `DTEND:${utcStamp(new Date(it.end ?? it.start))}`)
    }
    if (it.description) lines.push(`DESCRIPTION:${escapeText(it.description)}`)
    if (it.location) lines.push(`LOCATION:${escapeText(it.location)}`)
    if (it.rrule) lines.push(`RRULE:${it.rrule}`)
    if (it.alarmMinutesBefore !== null && it.alarmMinutesBefore !== undefined) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(it.title)}`, it.alarmMinutesBefore >= 0 ? `TRIGGER:-PT${Math.round(it.alarmMinutesBefore)}M` : `TRIGGER:PT${Math.round(-it.alarmMinutesBefore)}M`, 'END:VALARM')
    }
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}

/** RRULE for a house event's repeat settings. */
export function eventRrule(recurrence: string, interval: number, until: string | null): string | null {
  if (recurrence === 'none') return null
  const freq = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' }[recurrence]
  if (!freq) return null
  return `FREQ=${freq}${interval > 1 ? `;INTERVAL=${interval}` : ''}${until ? `;UNTIL=${dateValue(until)}T235959Z` : ''}`
}

export function downloadIcs(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.ics') ? filename : `${filename}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
