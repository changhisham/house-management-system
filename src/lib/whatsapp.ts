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
