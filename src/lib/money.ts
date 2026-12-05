/**
 * Money is handled as integer cents (sen) in the client and NUMERIC(12,2)
 * in PostgreSQL. Floating point is never used for arithmetic: values from
 * the API are parsed from their decimal string form, and values sent back
 * are serialized as fixed 2-decimal strings.
 */
export type Cents = number

const MONEY_RE = /^-?\d+(\.\d{1,2})?$/

/** Parse an API/DB numeric (string or number) into integer cents, exactly. */
export function toCents(value: string | number | null | undefined): Cents {
  if (value === null || value === undefined || value === '') return 0
  const str = typeof value === 'number' ? numberToPlainString(value) : value.trim()
  if (!/^-?\d+(\.\d+)?$/.test(str)) throw new Error(`Invalid money value: ${value}`)
  const negative = str.startsWith('-')
  const [intPart, fracPart = ''] = str.replace('-', '').split('.')
  if (fracPart.length > 2 && /[1-9]/.test(fracPart.slice(2))) {
    throw new Error(`Money value has more than 2 decimals: ${value}`)
  }
  const cents = Number(intPart) * 100 + Number((fracPart + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents)) throw new Error(`Money value out of range: ${value}`)
  return negative ? -cents : cents
}

function numberToPlainString(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Invalid money value: ${n}`)
  // toFixed(2) is exact for values that were originally 2-decimal numerics
  // within the safe range; it never introduces >2 decimals.
  return n.toFixed(2)
}

/** Serialize cents to a decimal string for the database ("1234.50"). */
export function fromCents(cents: Cents): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`Invalid cents: ${cents}`)
  const negative = cents < 0
  const abs = Math.abs(cents)
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
  return negative ? `-${s}` : s
}

/** Validate user input like "12", "12.5", "12.50". */
export function isValidMoneyInput(input: string): boolean {
  return MONEY_RE.test(input.trim().replace(/,/g, ''))
}

export function parseMoneyInput(input: string): Cents {
  const clean = input.trim().replace(/,/g, '')
  if (!MONEY_RE.test(clean)) throw new Error('Enter a valid amount, e.g. 120.50')
  return toCents(clean)
}

const formatter = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** "RM 1,234.50" — formatting only; the number never re-enters arithmetic. */
export function formatMoney(cents: Cents, opts: { sign?: boolean; currency?: string } = {}): string {
  const currency = opts.currency ?? 'RM'
  const abs = formatter.format(Math.abs(cents) / 100)
  const sign = cents < 0 ? '−' : opts.sign && cents > 0 ? '+' : ''
  return `${sign}${currency} ${abs}`
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0)
}
