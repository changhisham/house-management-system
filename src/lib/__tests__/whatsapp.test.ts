import { describe, expect, it } from 'vitest'
import { whatsappLink } from '../whatsapp'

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
