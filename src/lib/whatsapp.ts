import { formatMoney, type Cents } from './money'

/**
 * Opens WhatsApp with the message typed in; the sender still presses send.
 * Without a number we can trust, WhatsApp asks who to send it to.
 */
export function whatsappLink(phone: string | null | undefined, text: string): string {
  return `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(text)}`
}

/** wa.me wants the full international number, digits only. */
function whatsappNumber(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '')
  if (phone?.trim().startsWith('+')) return digits
  if (digits.startsWith('00')) return digits.slice(2)
  // shortcut: local numbers are assumed Malaysian (+60), add a country setting if houses elsewhere use this
  if (digits.startsWith('0')) return `60${digits.slice(1)}`
  return digits.startsWith('60') ? digits : ''
}

interface MessageItem {
  label: string
  cents: Cents
}

export interface DuesMessage {
  title: string
  subtitle: string
  people: Array<{ name: string; totalCents: Cents; items: MessageItem[] }>
  /** What others still owe the sender, apart from the dues above. */
  owed: { to: string; people: Array<{ name: string; items: MessageItem[] }> }
  /** Anything that makes the totals incomplete. */
  notes: string[]
}

/** The month's dues as a group message. WhatsApp shows *text* in bold. */
export function duesMessage({ title, subtitle, people, owed, notes }: DuesMessage): string {
  const list = (items: MessageItem[]) => items.map((i) => `${formatMoney(i.cents)} (${i.label})`).join(' + ')
  return [
    `🏠 *${title}*\n${subtitle}`,
    ...people.map((p) => [`*${p.name}: ${formatMoney(p.totalCents)}*`, list(p.items)].filter(Boolean).join('\n')),
    ...(owed.people.length ? [[`💸 *Still owed to ${owed.to} (not in the totals above)*`, ...owed.people.map((p) => `${p.name}: ${list(p.items)}`)].join('\n')] : []),
    ...(notes.length ? [notes.map((n) => `⚠️ ${n}`).join('\n')] : []),
  ].join('\n\n')
}
