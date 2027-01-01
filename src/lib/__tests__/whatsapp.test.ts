import { describe, expect, it } from 'vitest'
import { duesMessage, whatsappLink } from '../whatsapp'

describe('whatsappLink', () => {
  it.each([
    ['+60 12-345 6789', '60123456789'],
    ['012-345 6789', '60123456789'],
    ['60123456789', '60123456789'],
    ['0065 9123 4567', '6591234567'],
    ['+65 9123 4567', '6591234567'],
    ['12 345 6789', ''], // no country: let the sender pick the contact
    [null, ''],
  ])('turns %s into %s', (phone, number) => {
    expect(whatsappLink(phone, 'Hi')).toBe(`https://wa.me/${number}?text=Hi`)
  })

  it('escapes the message', () => {
    expect(whatsappLink(null, 'Gas & water?')).toBe('https://wa.me/?text=Gas%20%26%20water%3F')
  })
})

describe('duesMessage', () => {
  const dues = {
    title: 'Rent & bills: January 2027',
    subtitle: 'January rent + December bills',
    people: [{ name: 'Chang', totalCents: 69846, items: [{ label: 'Sewa', cents: 65000 }, { label: 'TNB December', cents: 4846 }] }],
    owed: { to: 'Chang', people: [] },
    notes: [],
  }

  it('lists each person, and leaves out empty parts', () => {
    expect(duesMessage(dues)).toBe('🏠 *Rent & bills: January 2027*\nJanuary rent + December bills\n\n*Chang: RM 698.46*\nRM 650.00 (Sewa) + RM 48.46 (TNB December)')
  })

  it('adds what is still owed and any missing amounts', () => {
    const owed = { to: 'Chang', people: [{ name: 'mandx', items: [{ label: 'Wifi', cents: 2000 }, { label: 'Dinner', cents: 1550 }] }] }
    expect(duesMessage({ ...dues, owed, notes: ['Waiting for TNB.'] })).toContain('\n\n💸 *Still owed to Chang (not in the totals above)*\nmandx: RM 20.00 (Wifi) + RM 15.50 (Dinner)\n\n⚠️ Waiting for TNB.')
  })
})
